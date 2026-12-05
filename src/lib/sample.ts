import type { Note } from "./types";

export const DEMO_SCRIPT =
  "Okay so, um, here is the plan for the launch. I want to, uh, send the notes to the team. " +
  "Let's meet at 5, actually 6pm tomorrow. First, review the draft second, add the budget numbers " +
  "third, send it to Sarah and copy the design team. You know, this should save us a lot of time.";

export const DEMO_MEETING =
  "Alright, let's start with the launch date. We decided to ship on the fourteenth. " +
  "Marketing will prepare the announcement by Friday. " +
  "I need to review the pricing page before we publish it. " +
  "Sarah, can you send the final screenshots to the team tomorrow? " +
  "We agreed to keep the free plan unlimited for personal use. " +
  "The docs need an update before launch. " +
  "Next week we should review the onboarding email. " +
  "Okay, that's everything, thanks everyone.";

export const LANDING_DEMO_TEXT =
  "so um I think we should meet at five, actually six, you know, and then like, send the deck over. " +
  "First, finish the slides second, add the numbers third, send it to the team.";

function daysAgo(days: number, hour: number): number {
  const date = new Date();
  date.setDate(date.getDate() - days);
  date.setHours(hour, 0, 0, 0);
  return date.getTime();
}

export function seedNotes(): Note[] {
  const welcome: Note = {
    id: "note-welcome",
    title: "Welcome to StratusNote",
    kind: "note",
    body:
      "This is your workspace. Press the mic and talk, or hold Ctrl + Space. Everything you say is cleaned up before it lands here: fillers go, self-corrections are applied, and lists become lists.\n\n" +
      "A few things worth knowing:\n\n" +
      "- The dictionary teaches StratusNote the names and jargon you use.\n" +
      "- Snippets expand a short phrase into a full block of text.\n" +
      "- Command mode rewrites a selection when you tell it what you want.\n" +
      "- The notetaker keeps meetings, then pulls out the summary, decisions and action items.\n\n" +
      "Open Settings to add your own words, switch languages, or change the tone. Nothing here leaves your browser, and every feature is free.",
    createdAt: daysAgo(1, 9),
    updatedAt: daysAgo(0, 8),
    durationSec: 96,
    tags: ["welcome"],
    pinned: true,
    deletedAt: null,
    speakerNames: [],
  };

  const meeting: Note = {
    id: "note-meeting-demo",
    title: "Q4 launch sync",
    kind: "meeting",
    body:
      "Speaker 1: Alright, let's start with the launch date. We decided to ship on the fourteenth.\n\n" +
      "Speaker 2: Marketing will prepare the announcement by Friday. I need to review the pricing page before we publish it.\n\n" +
      "Speaker 1: Sarah, can you send the final screenshots to the team tomorrow?\n\n" +
      "Speaker 3: We agreed to keep the free plan unlimited for personal use. The docs need an update before launch.\n\n" +
      "Speaker 2: Next week we should review the onboarding email. Okay, that's everything, thanks everyone.",
    createdAt: daysAgo(2, 14),
    updatedAt: daysAgo(2, 14),
    durationSec: 412,
    tags: ["q4", "launch"],
    pinned: false,
    deletedAt: null,
    speakerNames: [],
  };

  const packing: Note = {
    id: "note-packing",
    title: "Packing list",
    kind: "note",
    body:
      "Packing list for the site visit.\n\n" +
      "1. Hard hat and high-visibility vest\n" +
      "2. Two printed copies of the traffic plan\n" +
      "3. Tablet, charger and the spare battery\n" +
      "4. Water and lunch\n" +
      "5. Camera for the inspection photos",
    createdAt: daysAgo(4, 7),
    updatedAt: daysAgo(4, 7),
    durationSec: 41,
    tags: ["travel"],
    pinned: false,
    deletedAt: null,
    speakerNames: [],
  };

  return [welcome, meeting, packing];
}
