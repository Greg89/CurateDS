"use client";
import Link from "next/link";
import { redirect } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { collectionQueryKey, fetchCollections } from "@/lib/collections";
import { CollectionFailure, CollectionLoading } from "./collection-states";
import { CollectionCover } from "./collection-cover";

export function CollectionsList({ afterSignIn = false }: { afterSignIn?: boolean }) {
  const query = useQuery({
    queryKey: collectionQueryKey,
    queryFn: fetchCollections,
  });
  if (query.isPending) return <CollectionLoading />;
  if (query.isError)
    return (
      <CollectionFailure
        error={query.error}
        retry={() => void query.refetch()}
      />
    );
  if (afterSignIn) {
    const [collection] = query.data;
    redirect(query.data.length === 1 ? `/collections/${collection.id}` : "/collections");
  }
  return (
    <section className="collection-picker">
      <header className="picker-heading">
        <h1>Your collections</h1>
        {query.data.length > 0 && (
          <Link className="button" href="/collections/new">
            New collection
          </Link>
        )}
      </header>
      {query.data.length === 0 ? (
        <div className="state-panel">
          <span className="large-mark" aria-hidden="true">
            ＋
          </span>
          <h2>A little space for what you love.</h2>
          <p>
            You don't have any collections yet. Start with something you love.
          </p>
          <Link className="button" href="/collections/new">
            Create your first collection
          </Link>
        </div>
      ) : (
        <ul className="collection-grid" role="list">
          {query.data.map((collection) => (
            <li key={collection.id}>
              <Link
                className="collection-card"
                href={`/collections/${collection.id}`}
                data-color={collection.color || "forest"}
              >
                <CollectionCover
                  key={collection.coverImageUrl}
                  url={collection.coverImageUrl}
                  name={collection.name}
                />
                <div className="card-caption">
                  <div>
                    <h2>{collection.name}</h2>
                    {collection.category && <span>{collection.category}</span>}
                  </div>
                  <span className="arrow" aria-hidden="true">
                    →
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
