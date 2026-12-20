using Amazon.S3;
using CurateDS.Infrastructure.Storage;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace CurateDS.Infrastructure.IntegrationTests;

public sealed class MediaStoragePolicyTests
{
    [Fact]
    public async Task RetiredPublicReadSetting_ShouldLeaveBucketPolicyUntouched()
    {
        var createdBucket = false;
        var changedPolicy = false;
        await using var server = await FakeS3Server.StartAsync((ctx, _) =>
        {
            if (ctx.Request.Query.ContainsKey("policy")) changedPolicy = true;
            else if (ctx.Request.Method == "PUT") createdBucket = true;
            ctx.Response.StatusCode = 200;
            return Task.CompletedTask;
        });
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Endpoint"] = server.BaseUrl,
            ["AccessKey"] = "test",
            ["SecretKey"] = "test",
            ["BucketName"] = "test-bucket",
            ["EnablePublicReadPolicy"] = "true"
        }).Build();
        var options = Options.Create(configuration.Get<MediaStorageOptions>()!);
        var initializer = new MediaStorageInitializer(options, NullLogger<MediaStorageInitializer>.Instance);

        await initializer.StartAsync(default);

        createdBucket.Should().BeTrue();
        changedPolicy.Should().BeFalse();
    }

    [Fact]
    public async Task PrivateEnforcement_ShouldFailWhenStorageIsNotConfigured()
    {
        var initializer = new MediaStorageInitializer(Options.Create(new MediaStorageOptions { EnforcePrivateReadPolicy = true }), NullLogger<MediaStorageInitializer>.Instance);
        Func<Task> start = () => initializer.StartAsync(default);
        await start.Should().ThrowAsync<InvalidOperationException>();
    }

    [Fact]
    public async Task PrivateEnforcement_ShouldFailIfPolicyRemovalIsDenied()
    {
        var deleted = false;
        await using var server = await FakeS3Server.StartAsync(async (ctx, _) =>
        {
            if (ctx.Request.Method == "DELETE")
            {
                deleted = true; ctx.Response.StatusCode = 403; ctx.Response.ContentType = "application/xml";
                await ctx.Response.Body.WriteAsync(System.Text.Encoding.UTF8.GetBytes("<Error><Code>AccessDenied</Code><Message>Denied</Message></Error>"));
            }
            else ctx.Response.StatusCode = 200;
        });
        var initializer = new MediaStorageInitializer(Options.Create(new MediaStorageOptions {
            Endpoint = server.BaseUrl, AccessKey = "test", SecretKey = "test", BucketName = "test-bucket",
            EnforcePrivateReadPolicy = true,
        }), NullLogger<MediaStorageInitializer>.Instance);
        Func<Task> start = () => initializer.StartAsync(default);
        await start.Should().ThrowAsync<AmazonS3Exception>(); deleted.Should().BeTrue();
    }

    [Theory]
    [InlineData("AccessDenied")]
    [InlineData("BucketAlreadyExists")]
    public async Task BucketFailure_WarnsWithoutProviderDetailsOnlyWhenStorageIsOptional(string errorCode)
    {
        await using var server = await FakeS3Server.StartAsync(async (ctx, _) =>
        {
            ctx.Response.StatusCode = errorCode == "AccessDenied" ? 403 : 409;
            ctx.Response.ContentType = "application/xml";
            await ctx.Response.Body.WriteAsync(System.Text.Encoding.UTF8.GetBytes(
                $"<Error><Code>{errorCode}</Code><Message>provider detail</Message></Error>"));
        });
        var logger = new StartupLogger();
        MediaStorageInitializer Initializer(bool required) => new(Options.Create(new MediaStorageOptions
        {
            Endpoint = server.BaseUrl, AccessKey = "test", SecretKey = "test", BucketName = "test-bucket",
            EnforcePrivateReadPolicy = required
        }), logger);

        await Initializer(false).StartAsync(default);
        var warning = logger.Warnings.Should().ContainSingle().Which;
        warning.Message.Should().NotContain("provider detail");
        warning.Error.Should().BeNull();

        Func<Task> start = () => Initializer(true).StartAsync(default);
        var failure = await start.Should().ThrowAsync<AmazonS3Exception>();
        failure.Which.ErrorCode.Should().Be(errorCode);
        logger.Warnings.Should().ContainSingle();
        server.Requests.Should().HaveCount(2);
    }

    [Fact]
    public async Task OptionalStorage_PropagatesRequestedCancellation()
    {
        await using var server = await FakeS3Server.StartAsync((_, _) => Task.CompletedTask);
        var logger = new StartupLogger();
        var initializer = new MediaStorageInitializer(Options.Create(new MediaStorageOptions
        {
            Endpoint = server.BaseUrl, AccessKey = "test", SecretKey = "test", BucketName = "test-bucket",
            EnforcePrivateReadPolicy = false
        }), logger);

        Func<Task> start = () => initializer.StartAsync(new CancellationToken(canceled: true));
        await start.Should().ThrowAsync<OperationCanceledException>();
        logger.Warnings.Should().BeEmpty();
    }

    private sealed class StartupLogger : ILogger<MediaStorageInitializer>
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
