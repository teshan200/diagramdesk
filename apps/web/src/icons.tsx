import type { InsertIcon } from "@diagramdesk/puml";

// Drawn on a 20-unit grid with the same marks UML itself uses.
const paths: Record<InsertIcon, string> = {
  actor: "M10 2.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM10 7.5V13M5.5 9.5h9M10 13l-4 4.5M10 13l4 4.5",
  box: "M3.5 3.5h13v6h-13zM10 9.5v2M10 13v2M10 16.5V18",
  arrow: "M2.5 10h15M13.5 6l4 4-4 4",
  return: "M17.5 10h-2M13.5 10h-3M8.5 10h-3M6.5 6l-4 4 4 4",
  note: "M3.5 3.5h9l4 4v9h-13zM12.5 3.5v4h4",
  group: "M2.5 3.5h15v13h-15zM2.5 7.5h4l2-2v-2M2.5 12.5h2M7 12.5h2M11.5 12.5h2M16 12.5h1.5",
  class: "M3.5 2.5h13v15h-13zM3.5 7h13M3.5 12h13",
  interface: "M10 3a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM10 10v7.5",
  inherit: "M10 2.5l4.5 6h-9zM10 8.5v9",
  state: "M6 4.5h8a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3zM3 8.5h14",
  start: "M3 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0M7 10h10.5M14 6.5l3.5 3.5-3.5 3.5",
  end: "M10 3.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM10 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  step: "M10 2v3.5M5.500 5.500h9a4 4 0 0 1 0 8h-9a4 4 0 0 1 0-8zM10 13.500V18",
  decision: "M10 3l7 7-7 7-7-7z",
  component: "M5.5 3.5h12v13h-12zM2.5 6h5v3h-5zM2.5 11h5v3h-5z",
  database: "M3.5 5.5c0-3.3 13-3.3 13 0v9c0 3.3-13 3.3-13 0zM3.5 5.5c0 3.3 13 3.3 13 0",
  cloud: "M6 15.500a3.500 3.500 0 0 1-.4-7 4.500 4.500 0 0 1 8.700-.6 3.800 3.800 0 0 1-.3 7.600z",
  usecase: "M10 5c-5 0-8 2-8 5s3 5 8 5 8-2 8-5-3-5-8-5z",
  entity: "M3.5 3.5h13v13h-13zM3.5 7.5h13M7.5 7.5v9",
  relation: "M2.5 10h15M4.5 7v6M6.5 7v6M12.5 10l5-4M12.5 10l5 4",
  branch: "M2.5 10h4M6.5 4.5v11M6.5 4.5h11M6.5 10h11M6.5 15.5h11",
  rectangle: "M2.5 5.5h15v9h-15z",
  join: "M1.5 10l3.5-3.5L8.5 10 5 13.5zM8.5 10h4M12.5 6.5h6v7h-6z",
  subtype: "M10 2.5v15M5.5 6.5v4a4.5 4.5 0 0 0 9 0v-4",
};

export function Icon({ name }: { name: InsertIcon }) {
  return (
    <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}
