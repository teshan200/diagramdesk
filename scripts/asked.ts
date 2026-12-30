/**
 * The conversation on the landing page. Its drawings are made from this, and a
 * connector test holds the page to what the tools really answer.
 */
export interface Call {
  tool: "create_diagram" | "update_diagram";
  name?: string;
  code?: string;
  edits?: { find: string; replace: string }[];
}

const free = "Seats --> Site : Yes\n";
const pay = "Visitor -> Site : Pay\n";
const ticket = "Site --> Visitor : Ticket for F7\n";
const inTime = { find: pay, replace: `alt Paid in time\n${pay}` };
const tooLate = (word: string) => ({
  find: ticket,
  replace: `${ticket}${word} Too late\nSite -> Seats : Release F7\nSite --> Visitor : F7 is free again\nend\n`,
});

export const asked: { request: string; calls: Call[] }[] = [
  {
    request: "Draw how someone books a cinema seat.",
    calls: [
      {
        tool: "create_diagram",
        name: "Cinema seat",
        code: `@startuml
!theme plain
hide footbox
actor Visitor
participant "Cinema site" as Site
database Seats

Visitor -> Site : Pick seat F7
Site -> Seats : Is F7 free?
${free}${pay}${ticket}@enduml
`,
      },
    ],
  },
  {
    request: "Hold the seat for ten minutes while they pay.",
    calls: [{ tool: "update_diagram", edits: [{ find: free, replace: `${free}Site -> Seats : Hold F7 for 10 minutes\n` }] }],
  },
  {
    request: "And if they do not pay in time?",
    calls: [
      // Sequence diagrams have no elseif, so this one comes back.
      { tool: "update_diagram", edits: [inTime, tooLate("elseif")] },
      { tool: "update_diagram", edits: [inTime, tooLate("else")] },
    ],
  },
  {
    request: "Now draw the tables this needs.",
    calls: [
      {
        tool: "create_diagram",
        name: "Cinema tables",
        code: `@startuml
!theme plain
entity Visitor {
  * email : text
  name : text
}
entity Booking {
  * id : number
  held_until : time
  paid : yes or no
}
entity Seat {
  * row : letter
  * number : number
}
Visitor ||--o{ Booking
Seat ||--o{ Booking
@enduml
`,
      },
    ],
  },
];
