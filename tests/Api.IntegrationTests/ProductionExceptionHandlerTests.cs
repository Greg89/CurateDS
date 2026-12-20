using System.Net;
using System.Text.Json;
using CurateDS.Api.Middleware;
using CurateDS.Api.Observability;
using FluentAssertions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Serilog;
using Serilog.Core;
using Serilog.Events;
using Serilog.Extensions.Logging;

namespace CurateDS.Api.IntegrationTests;

public sealed class ProductionExceptionHandlerTests
{
    [Fact]
    public async Task FailureKeepsCorrelatedExceptionWithoutCopyingRequestDetailsIntoError()
    {
        var failure = new InvalidOperationException("internal diagnostic detail");
        var sink = new CaptureSink();
        using var logger = new LoggerConfiguration().Enrich.FromLogContext().WriteTo.Sink(sink).CreateLogger();
        using var factory = new SerilogLoggerFactory(logger);
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Production" });
        builder.WebHost.UseTestServer();
        builder.Logging.ClearProviders();
        builder.Services.AddSingleton(factory.CreateLogger<Program>());
        await using var app = builder.Build();
        app.UseMiddleware<CorrelationIdMiddleware>();
        app.UseCurateDsExceptionHandler();
        app.Run(_ => throw failure);
        await app.StartAsync();

        using var client = app.GetTestClient();
        using var response = await client.PostAsync("/private-route", null);

        response.StatusCode.Should().Be(HttpStatusCode.InternalServerError);
        var correlationId = response.Headers.GetValues(CorrelationIdMiddleware.HeaderName).Single();
        correlationId.Should().NotBeNullOrWhiteSpace();
        var body = await response.Content.ReadAsStringAsync();
        body.Should().NotContain(failure.Message);
        using var json = JsonDocument.Parse(body);
        json.RootElement.GetProperty("error").GetString().Should().Be("An unexpected error occurred.");
        json.RootElement.GetProperty("correlationId").GetString().Should().Be(correlationId);

        var entry = sink.Events.Should().ContainSingle().Which;
        entry.Level.Should().Be(LogEventLevel.Error);
        entry.Exception.Should().BeSameAs(failure);
        entry.Properties["CorrelationId"].Should().Be(new ScalarValue(correlationId));
        entry.RenderMessage().Should().NotContain("POST").And.NotContain("/private-route");
        entry.Properties.Keys.Should().NotContain("Method").And.NotContain("Path");
    }

    private sealed class CaptureSink : ILogEventSink
    {
        public List<LogEvent> Events { get; } = [];
        public void Emit(LogEvent logEvent) => Events.Add(logEvent);
    }
}
