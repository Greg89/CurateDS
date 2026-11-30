using Amazon.S3;
using CurateDS.Infrastructure.Storage;
using FluentAssertions;
using Microsoft.Extensions.Configuration;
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
}
