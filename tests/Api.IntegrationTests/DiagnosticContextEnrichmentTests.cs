using CurateDS.Api.Observability;
using FluentAssertions;
using Microsoft.AspNetCore.Http;
using Serilog;

namespace CurateDS.Api.IntegrationTests;

public sealed class DiagnosticContextEnrichmentTests
{
    [Fact]
    public void Enrich_LogsOnlyPopulatedAllowlistedRouteValues()
    {
        var context = new DefaultHttpContext();
        var collectionId = Guid.NewGuid();
        context.Request.RouteValues["CollectionId"] = collectionId;
        context.Request.RouteValues["itemId"] = "example";
        context.Request.RouteValues["tagId"] = "  ";
        context.Request.RouteValues["locationId"] = null;
        context.Request.RouteValues["extra"] = "unlisted";
        var log = new RecordingContext();

        DiagnosticContextEnrichment.Enrich(log, context);

        log.Properties.Keys.Should().BeEquivalentTo("ClientIp", "UserAgent", "CollectionId", "ItemId");
        log.Properties["CollectionId"].Should().Be(collectionId.ToString());
        log.Properties["ItemId"].Should().Be("example");
    }

    private sealed class RecordingContext : IDiagnosticContext
    {
        public Dictionary<string, object?> Properties { get; } = new();

        public void Set(string propertyName, object? value, bool destructureObjects = false) =>
            Properties.Add(propertyName, value);

        public void SetException(Exception exception) => throw new InvalidOperationException("Unexpected exception", exception);
    }
}
