using CurateDS.Infrastructure.Persistence;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.EntityFrameworkCore.Storage;

namespace CurateDS.Infrastructure.IntegrationTests;

public sealed class IdempotentMigrationTests
{
    [PostgresTheory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ScriptMatchesStartupAndCanBeReplayed(bool upgrade)
    {
        await using var baseline = await TransactionTestDatabase.OpenAsync();
        await using var startup = new CatalogDbContext(baseline.Options);
        await startup.Database.MigrateAsync();
        var expectedColumns = await ReadColumns(startup);

        await using var database = await TransactionTestDatabase.OpenAsync();
        await using var db = new CatalogDbContext(database.Options);
        var migrator = db.GetService<IMigrator>();
        var id = Guid.NewGuid();
        var owner = Guid.NewGuid();
        const string createdBy = "legacy-creator";
        if (upgrade)
        {
            await migrator.MigrateAsync("20260502225549_AddItemTypes");
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO collections ("Id", "OwnerId", "Name", "CreatedUtc", "CreatedBy")
                VALUES ({id}, {owner}, 'Before upgrade', {DateTime.UtcNow}, {createdBy})
                """);
        }
        else
        {
            await db.GetService<IRelationalDatabaseCreator>().CreateAsync();
        }

        var script = migrator.GenerateScript(options: MigrationsSqlGenerationOptions.Idempotent);
        await db.Database.OpenConnectionAsync();
        for (var pass = 0; pass < 2; pass++)
        {
            await using var command = db.Database.GetDbConnection().CreateCommand();
            command.CommandText = script;
            await command.ExecuteNonQueryAsync();

            (await db.Database.GetAppliedMigrationsAsync()).Should().Equal(db.Database.GetMigrations());
            (await ReadColumns(db)).Should().Equal(expectedColumns);
            if (upgrade)
            {
                var collection = await db.Collections.AsNoTracking().SingleAsync();
                collection.Id.Should().Be(id);
                collection.OwnerId.Should().Be(owner.ToString());
                collection.CreatedBy.Should().Be(createdBy);
                collection.Name.Should().Be("Before upgrade");
            }
        }
    }

    private static Task<List<string>> ReadColumns(CatalogDbContext db) =>
        db.Database.SqlQueryRaw<string>("""
            SELECT concat_ws('|', table_name, column_name, udt_name, character_maximum_length,
                             is_nullable, column_default) AS "Value"
            FROM information_schema.columns
            WHERE table_schema = 'public'
            ORDER BY table_name, column_name
            """).ToListAsync();

    private sealed class PostgresTheoryAttribute : TheoryAttribute
    {
        public PostgresTheoryAttribute()
        {
            if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("CURATEDS_TEST_POSTGRES")))
                Skip = "Requires the isolated PostgreSQL integration test runner.";
        }
    }
}
