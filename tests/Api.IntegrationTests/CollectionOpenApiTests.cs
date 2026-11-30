using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using CurateDS.Api.Collections;
using FluentAssertions;

namespace CurateDS.Api.IntegrationTests;

public sealed class CollectionOpenApiTests : IClassFixture<CollectionApiFactory>
{
    private readonly HttpClient _client;
    public CollectionOpenApiTests(CollectionApiFactory factory) => _client = factory.CreateClient();

    [Fact]
    public async Task WebContractSnapshot_ShouldMatchApiOperationsAndSchemas()
    {
        var live = (await _client.GetFromJsonAsync<JsonObject>("/openapi/v1.json"))!;
        var file = Path.Combine(AppContext.BaseDirectory, "collections.openapi.json");
        var snapshot = JsonNode.Parse(await File.ReadAllTextAsync(file))!;

        foreach (var (path, operations) in snapshot["paths"]!.AsObject())
        {
            foreach (var (method, expected) in operations!.AsObject())
            {
                JsonNode.DeepEquals(expected, live["paths"]?[path]?[method]).Should().BeTrue(
                    "the web contract for {0} {1} must match the API", method, path);
            }
        }

        foreach (var (name, expected) in snapshot["components"]!["schemas"]!.AsObject())
        {
            JsonNode.DeepEquals(expected, live["components"]?["schemas"]?[name]).Should().BeTrue(
                "the web contract for schema {0} must match the API", name);
        }
    }

    [Fact]
    public async Task CollectionList_ShouldPublishTheResponseContractUsedByWeb()
    {
        using var response = await _client.GetAsync("/openapi/v1.json");
        response.EnsureSuccessStatusCode();
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var schema = document.RootElement.GetProperty("paths").GetProperty("/collections")
            .GetProperty("get").GetProperty("responses").GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema");
        schema.GetProperty("type").GetString().Should().Be("array");
        schema.GetProperty("items").GetProperty("$ref").GetString()
            .Should().Be("#/components/schemas/CollectionResponse");
        var properties = document.RootElement.GetProperty("components").GetProperty("schemas")
            .GetProperty("CollectionResponse").GetProperty("properties");
        properties.GetProperty("id").GetProperty("format").GetString().Should().Be("uuid");
        properties.GetProperty("name").GetProperty("type").GetString().Should().Be("string");
        properties.GetProperty("createdUtc").GetProperty("format").GetString().Should().Be("date-time");

        using var created = await _client.PostAsJsonAsync("/collections", new { name = "Contract Collection" });
        created.EnsureSuccessStatusCode();
        var collection = await created.Content.ReadFromJsonAsync<CollectionResponse>();
        var collections = await _client.GetFromJsonAsync<CollectionResponse[]>("/collections");
        collections.Should().Contain(entry => entry.Id == collection!.Id && entry.Name == collection.Name);
    }
}
