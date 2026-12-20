using CurateDS.Api.Collections;
using CurateDS.Api.Configuration;
using CurateDS.Application.Publications;
using FluentAssertions;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace CurateDS.Api.IntegrationTests;

public sealed class PublicationRecoveryTests
{
    private static readonly IConfiguration Enabled = new ConfigurationBuilder()
        .AddInMemoryCollection(new Dictionary<string, string?> { ["Publication:Enabled"] = "true" }).Build();

    private static async Task<object?> InvokeAsync(bool anonymous, Exception failure, CancellationToken request)
    {
        using var services = new ServiceCollection().AddSingleton(Enabled).BuildServiceProvider();
        var context = new DefaultHttpContext { RequestServices = services, RequestAborted = request };
        var filter = new PublicationEndpoints.BoundaryFilter(anonymous);
        return await filter.InvokeAsync(EndpointFilterInvocationContext.Create(context), _ => throw failure);
    }

    [Theory]
    [InlineData(true, true)]
    [InlineData(false, true)]
    [InlineData(true, false)]
    [InlineData(false, false)]
    public async Task ActiveRequest_ReturnsOnlyGenericUnavailableForProviderFailure(bool anonymous, bool timeout)
    {
        Exception failure = timeout ? new OperationCanceledException("private detail") : new IOException("private detail");
        var result = await InvokeAsync(anonymous, failure, default);
        result.Should().BeAssignableTo<IStatusCodeHttpResult>().Which.StatusCode.Should().Be(503);
        var body = result.Should().BeAssignableTo<IValueHttpResult>().Which.Value;
        System.Text.Json.JsonSerializer.Serialize(body).Should().Be("""{"code":"showcase_unavailable"}""");
    }

    [Fact]
    public async Task RequestAbort_PropagatesCancellation()
    {
        var token = new CancellationToken(canceled: true);
        var failure = new OperationCanceledException(token);
        var invoke = () => InvokeAsync(true, failure, token);
        (await invoke.Should().ThrowAsync<OperationCanceledException>()).Which.Should().BeSameAs(failure);
    }

    [Fact]
    public async Task FatalFailure_IsNotConvertedToUnavailable()
    {
        var failure = new OutOfMemoryException("synthetic");
        var invoke = () => InvokeAsync(false, failure, default);
        (await invoke.Should().ThrowAsync<OutOfMemoryException>()).Which.Should().BeSameAs(failure);
    }

    [Fact]
    public async Task Cleanup_RetriesOnNextTickAndStopsOnShutdown()
    {
        using var stop = new CancellationTokenSource();
        var attempts = 0;
        var ticks = 0;
        var log = new CleanupLog();
        using var services = new ServiceCollection().AddScoped<IPublicationService>(_ =>
        {
            if (++attempts == 1) throw new IOException("private detail");
            stop.Cancel();
            throw new OperationCanceledException(stop.Token);
        }).BuildServiceProvider();
        var worker = new PublicationCleanupWorker(services.GetRequiredService<IServiceScopeFactory>(), Enabled, log);
        await worker.RunCleanupLoopAsync(_ => ValueTask.FromResult(++ticks <= 3), stop.Token);

        attempts.Should().Be(2);
        ticks.Should().Be(2);
        var warning = log.Warnings.Should().ContainSingle().Which;
        warning.Error.Should().BeNull();
        warning.Message.Should().Be("Publication derivative cleanup will retry on the next interval.");
    }

    [Fact]
    public async Task Cleanup_DoesNotRetryFatalFailure()
    {
        var failure = new OutOfMemoryException("synthetic");
        using var services = new ServiceCollection().AddScoped<IPublicationService>(_ => throw failure).BuildServiceProvider();
        var log = new CleanupLog();
        var worker = new PublicationCleanupWorker(services.GetRequiredService<IServiceScopeFactory>(), Enabled, log);
        var ticks = 0;
        var run = () => worker.RunCleanupLoopAsync(_ => ValueTask.FromResult(++ticks == 1), default);
        (await run.Should().ThrowAsync<OutOfMemoryException>()).Which.Should().BeSameAs(failure);
        log.Warnings.Should().BeEmpty();
    }

    private sealed class CleanupLog : ILogger<PublicationCleanupWorker>
    {
        public List<(string Message, Exception? Error)> Warnings { get; } = new();
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            if (logLevel == LogLevel.Warning) Warnings.Add((formatter(state, exception), exception));
        }
    }
}
