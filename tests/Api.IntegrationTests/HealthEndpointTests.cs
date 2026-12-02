using FluentAssertions;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;

namespace CurateDS.Api.IntegrationTests;

public sealed class HealthEndpointTests : IClassFixture<CollectionApiFactory>
{
    private readonly CollectionApiFactory _factory;

    public HealthEndpointTests(CollectionApiFactory factory)
    {
        _factory = factory;
    }

    [Fact]
    public async Task GetRoot_ShouldReturnSuccessStatusCode()
    {
        var client = _factory.CreateClient();

        var response = await client.GetAsync("/");

        response.IsSuccessStatusCode.Should().BeTrue();
    }

    [Theory]
    [InlineData("0123456789abcdef0123456789abcdef01234567", true)]
    [InlineData("invalid", false)]
    [InlineData(null, false)]
    public async Task HealthReportsOnlyAValidConfiguredRevision(string? revision, bool expected)
    {
        using var configured = _factory.WithWebHostBuilder(builder => builder.ConfigureAppConfiguration((_, config) =>
            config.AddInMemoryCollection(new Dictionary<string, string?> { ["RAILWAY_GIT_COMMIT_SHA"] = revision })));
        using var client = configured.CreateClient();
        using var response = await client.GetAsync("/health");

        response.EnsureSuccessStatusCode();
        (await response.Content.ReadAsStringAsync()).Should().Be("Healthy");
        response.Headers.Contains("X-CurateDS-Commit").Should().Be(expected);
        if (expected) response.Headers.GetValues("X-CurateDS-Commit").Should().ContainSingle().Which.Should().Be(revision);
    }
}
