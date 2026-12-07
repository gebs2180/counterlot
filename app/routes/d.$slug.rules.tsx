/** Official rules for one drawing, generated from its settings (app/lib/rules.ts). */
import { TextLink } from "~/components/text-link";
import { getApp } from "~/lib/app-context.server";
import { getDrawingBySlug } from "~/lib/public-drawing.server";
import { officialRules } from "~/lib/rules";
import { site } from "~/lib/site";

import type { Route } from "./+types/d.$slug.rules";

export function meta({ loaderData }: Route.MetaArgs) {
  return [{ title: `${loaderData?.title ?? "Official rules"} · ${site.name}` }, { name: "robots", content: "noindex" }];
}

export async function loader({ params, context }: Route.LoaderArgs) {
  const { db, config } = getApp(context);
  const row = await getDrawingBySlug(db, params.slug);
  const base = `${config.appUrl}/d/${row.slug}`;
  const rules = officialRules(row, { entry: base, results: `${base}/results`, privacy: `${config.appUrl}/#privacy` });
  return { slug: row.slug, ...rules };
}

export default function Rules({ loaderData }: Route.ComponentProps) {
  return (
    <article className="flex max-w-2xl flex-col gap-6 py-10 sm:py-14">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight text-balance">{loaderData.title}</h1>
        <p className="text-sm text-muted-foreground">
          <TextLink to={`/d/${loaderData.slug}`}>Back to the drawing</TextLink>
        </p>
      </header>
      <ol className="flex list-decimal flex-col gap-6 pl-6">
        {loaderData.sections.map((section) => (
          <li key={section.heading} className="flex flex-col gap-2">
            <h2 className="text-lg font-semibold">{section.heading}</h2>
            {section.paragraphs.map((paragraph) => (
              <p key={paragraph} className="break-words">
                {paragraph}
              </p>
            ))}
          </li>
        ))}
      </ol>
    </article>
  );
}
