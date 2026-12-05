/** Meeting skeletons offered when a meeting note is still empty. */
export interface MeetingTemplate {
  id: string;
  label: string;
  blurb: string;
  title: string;
  body: string;
}

export const MEETING_TEMPLATES: MeetingTemplate[] = [
  {
    id: "standup",
    label: "Standup",
    blurb: "Yesterday, today, blockers.",
    title: "Standup",
    body: "Standup\n\nYesterday\n- \n\nToday\n- \n\nBlockers\n- ",
  },
  {
    id: "one-on-one",
    label: "1:1",
    blurb: "Wins, concerns, next steps.",
    title: "1:1",
    body: "1:1\n\nWins since we last spoke\n- \n\nConcerns\n- \n\nNext steps\n- ",
  },
  {
    id: "client-call",
    label: "Client call",
    blurb: "Goals, decisions, follow-ups.",
    title: "Client call",
    body: "Client call\n\nGoals\n- \n\nWhat we decided\n- \n\nFollow-ups\n- ",
  },
];

export function meetingTemplate(id: string): MeetingTemplate | null {
  return MEETING_TEMPLATES.find((template) => template.id === id) ?? null;
}
