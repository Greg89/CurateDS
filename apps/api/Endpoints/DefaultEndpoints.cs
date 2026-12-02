using Microsoft.AspNetCore.Diagnostics.HealthChecks;

namespace CurateDS.Api.Endpoints;

internal static class DefaultEndpoints
{
    public static IEndpointRouteBuilder MapDefaultEndpoints(this WebApplication app)
    {
        app.MapGet("/", () => Results.Ok(new
        {
            name = "CurateDS API",
            status = "ok",
            utc = DateTime.UtcNow
        }));

        app.MapGet("/ready", () => Results.Ok(new
        {
            status = "ready",
            utc = DateTime.UtcNow
        }));

        var health = new HealthCheckOptions();
        var revision = app.Configuration["RAILWAY_GIT_COMMIT_SHA"];
        if (revision is { Length: 40 } && revision.All(char.IsAsciiHexDigitLower))
        {
            var writeHealth = health.ResponseWriter;
            health.ResponseWriter = (context, report) =>
            {
                context.Response.Headers["X-CurateDS-Commit"] = revision;
                return writeHealth(context, report);
            };
        }
        app.MapHealthChecks("/health", health);

        if (app.Environment.IsDevelopment())
        {
            app.MapOpenApi();
        }

        return app;
    }
}
