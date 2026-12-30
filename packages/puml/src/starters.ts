import type { DiagramType } from "./detect.ts";

interface Starter {
  type: Exclude<DiagramType, "other">;
  name: string;
  source: string;
}

const sheet = (kind: string, body: string) => `@start${kind}\n!theme plain\n\n${body.trim()}\n@end${kind}\n`;

/** One small, realistic drawing for each diagram type. */
export const starters: Starter[] = [
  {
    type: "sequence",
    name: "Library book loan",
    source: sheet("uml", `
actor Reader
participant "Front desk" as Desk
participant Catalogue
database Loans

Reader -> Desk : Borrow "Dune"
Desk -> Catalogue : Find a free copy
Catalogue --> Desk : Copy 3, shelf F12

alt Reader has no overdue books
  Desk -> Loans : Record loan, 21 days
  Loans --> Desk : Due 14 March
  Desk --> Reader : Book and due date
else Something is overdue
  Desk --> Reader : Return the late book first
end
`),
  },
  {
    type: "class",
    name: "Bicycle parts",
    source: sheet("uml", `
class Bicycle {
  +frameSize: int
  +ride()
}
class Wheel {
  +diameter: int
}
abstract class Brake {
  +squeeze()
}
class DiscBrake
class RimBrake

Bicycle *-- "2" Wheel
Bicycle o-- "2" Brake
Brake <|-- DiscBrake
Brake <|-- RimBrake
`),
  },
  {
    type: "state",
    name: "Parcel locker",
    source: sheet("uml", `
[*] --> Empty
Empty --> Holding : courier drops parcel
Holding --> Open : correct code
Open --> Empty : parcel taken
Holding --> Expired : 5 days pass
Expired --> Empty : courier collects
`),
  },
  {
    type: "activity",
    name: "Making tea",
    source: sheet("uml", `
start
:Boil water;
if (Loose leaf?) then (yes)
  :Fill the strainer;
else (no)
  :Drop in a bag;
endif
:Pour and wait 4 minutes;
stop
`),
  },
  {
    type: "component",
    name: "Weather station",
    source: sheet("uml", `
[Rain gauge] as Rain
[Wind sensor] as Wind
[Logger] as Logger
database Readings
[Public display] as Display

Rain --> Logger
Wind --> Logger
Logger --> Readings : every 10 min
Display --> Readings : latest value
`),
  },
  {
    type: "usecase",
    name: "Tool library",
    source: sheet("uml", `
left to right direction
actor Member
actor Volunteer

Member --> (Reserve a tool)
Member --> (Return a tool)
Volunteer --> (Return a tool)
Volunteer --> (Mark as broken)
`),
  },
  {
    type: "er",
    name: "Recipe box",
    source: sheet("uml", `
entity Recipe {
  * id : number
  --
  title : text
  minutes : number
}
entity Ingredient {
  * id : number
  --
  name : text
}
entity Quantity {
  amount : text
}

Recipe ||--o{ Quantity
Ingredient ||--o{ Quantity
`),
  },
  {
    type: "chen",
    name: "Dog adoptions",
    source: sheet("chen", `
entity Person {
  Email <<key>>
  Phone <<multi>>
}
entity Dog {
  Chip <<key>>
  Born
  Age <<derived>>
}
relationship Adopts {
  Date
}

Adopts -1- Person
Adopts -N- Dog
`),
  },
  {
    type: "c4",
    name: "Bike repair shop",
    // Left without a theme, because C4 has colours of its own.
    source: `@startuml
!include <C4/C4_Container>

Person(owner, "Bike owner", "Has a flat tyre")
Person(mechanic, "Mechanic")
System_Boundary(shop, "Repair shop") {
  Container(site, "Booking site", "React", "Shows free slots")
  Container(planner, "Planner", "Node", "Hands out the work")
  ContainerDb(jobs, "Jobs", "SQLite", "Repairs and parts used")
}
System_Ext(parts, "Parts supplier")

Rel(owner, site, "Books a repair", "HTTPS")
Rel(mechanic, planner, "Marks jobs done")
Rel_R(site, planner, "Asks for a slot", "JSON")
Rel(planner, jobs, "Reads and writes")
Rel(planner, parts, "Orders tubes", "Email")
@enduml
`,
  },
  {
    type: "azure",
    name: "Parking permits",
    source: `@startuml
!include <azure/AzureCommon>
!include <azure/Compute/AzureFunction>
!include <azure/Databases/AzureCosmosDb>
!include <azure/Integration/AzureServiceBus>
!include <azure/Web/AzureWebApp>

actor Driver
AzureWebApp(site, "Permit site", "React")
AzureServiceBus(requests, "Requests", "Queue")
AzureFunction(check, "Check the plate", "Node")
AzureCosmosDb(permits, "Permits", "JSON")

Driver --> site : asks for a permit
site -right-> requests : adds a request
requests --> check : starts
check -left-> permits : saves
site --> permits : shows
@enduml
`,
  },
  {
    type: "mindmap",
    name: "Garden plan",
    source: sheet("mindmap", `
* Garden
** Beds
*** Tomatoes
*** Beans
** Paths
*** Gravel
** Water
*** Rain barrel
`),
  },
];
