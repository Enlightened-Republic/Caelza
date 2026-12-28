// The Simple layout's two combined places (lib/simple.logic.ts PLACE_TABS):
// "Where I live" (this phone's body, other devices, your apps) and "Style"
// (looks, shop, make). Each is the existing page under a row of tabs, chosen
// by `?tab=`, so every link to /bodies or /looks still works on its own.
import { Suspense } from "react";
import { useSearchParams } from "react-router-dom";

import { PageHeader } from "@/components/ui";
import { PLACE_TABS, placeTab } from "@/lib/simple.logic";
import { Bodies, Connect, Looks, Make, Pairing, Shop } from "@/router/lazyPages";

const PAGES: Record<string, React.ComponentType> = {
  bodies: Bodies,
  devices: Pairing,
  connect: Connect,
  looks: Looks,
  shop: Shop,
  make: Make,
};

function Place({ group, title, description }: { group: "where" | "style"; title: string; description: string }) {
  const [params, setParams] = useSearchParams();
  const tab = placeTab(group, params.get("tab"));
  const Page = PAGES[tab]!;
  return (
    <div>
      {/* The same gutters as the page under the tabs (16 px on a phone), so the two titles' edges line up. */}
      <div className="space-y-3 px-4 pt-4 sm:px-6 sm:pt-6">
        <PageHeader title={title} description={description} />
        <div role="tablist" aria-label={title} className="flex flex-wrap gap-2" data-place={group}>
          {PLACE_TABS[group].map((t) => {
            const on = t.id === tab;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={on}
                title={t.hint}
                onClick={() => setParams({ tab: t.id }, { replace: true })}
                className={[
                  "rounded-full border px-3 py-1.5 text-sm transition-colors",
                  on ? "border-pc-accent bg-pc-accent/10 text-pc-text" : "border-pc-border text-pc-text-secondary hover:border-pc-accent/50",
                ].join(" ")}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>
      {/* data-place-page: the page keeps its buttons but not a second title (caelza-brand.css). */}
      <div data-place-page={tab}>
        <Suspense fallback={<p className="p-6 text-sm text-pc-text-muted">…</p>}>
          <Page />
        </Suspense>
      </div>
    </div>
  );
}

/** Where I live: Bodies, Pairing and Connect together. */
export function WhereILive() {
  return (
    <Place
      group="where"
      title="Where I live"
      description="The phone they live in, the other devices that can reach them, and the apps they can use."
    />
  );
}

/** Style: Looks, Shop and Make together. */
export function Style() {
  return <Place group="style" title="Style" description="How they look, new things to wear, and things to make." />;
}
