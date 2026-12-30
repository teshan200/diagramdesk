/** The small drawings at the top of the landing page, one for each kind the editor starts with. */
import type { starters } from "../packages/puml/src/index.ts";

const uml = (body: string) => `@startuml\n!theme plain\nskinparam ranksep 25\nskinparam nodesep 25\n${body}\n@enduml\n`;

export const kinds: Record<(typeof starters)[number]["type"], string> = {
  sequence: uml(`hide footbox
participant You
participant Shop
You -> Shop : order
You <-- Shop : ready`),
  class: uml(`hide empty members
class Pet {
  feed()
}
Pet <|-- Cat
Pet <|-- Dog`),
  state: uml(`hide empty description
[*] -> Open
Open --> Shut
Shut --> Open`),
  activity: uml(`start
if (Hot?) then (yes)
  :Pour;
else (no)
  :Wait;
endif`),
  component: uml(`[Site] --> [Stock]
[Site] -() API`),
  usecase: uml(`actor You
You --> (Rent a bike)`),
  er: uml(`hide circle
hide empty members
entity Guest {
  * id
}
entity Room
Guest ||--o{ Room`),
  chen: `@startchen
!theme plain
skinparam ranksep 20
skinparam nodesep 15
entity Dog {
  age
}
entity Toy {
}
relationship HAS {
}
HAS -1- Dog
HAS -N- Toy
@endchen
`,
  c4: uml(`!include <C4/C4_Context>
HIDE_STEREOTYPE()
Person(you, "You")
System(shop, "Shop")
Rel(you, shop, "Uses")`),
  azure: uml(`!include <azure/AzureCommon>
!include <azure/Web/AzureWebApp>
!include <azure/Databases/AzureSqlDatabase>
rectangle "<$AzureWebApp,scale=0.7,color=#0072C6>" as site
rectangle "<$AzureSqlDatabase,scale=0.7,color=#0072C6>" as data
site --> data`),
  mindmap: `@startmindmap
!theme plain
* Trip
** Map
** Food
** Tent
@endmindmap
`,
};
