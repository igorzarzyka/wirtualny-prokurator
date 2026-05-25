
export interface Message {
  id: string;
  sender: 'prosecutor' | 'suspect';
  text: string;
  timestamp: Date;
  suspectId: string;
}

export interface TestimonyNode {
  id: string;
  label: string;
  type: 'event' | 'person' | 'location' | 'evidence';
  suspects: string[]; // which suspects mentioned this
  status: 'confirmed' | 'contradiction' | 'unverified';
}

export interface TestimonyLink {
  source: string;
  target: string;
  type: 'relates' | 'contradicts' | 'supports';
}

export interface CaseEvent {
  id: string;
  time: string;
  description: string;
  suspectId: string;
  importance: 'low' | 'medium' | 'high';
  nodeId?: string;
}

export interface Suspect {
  id: string;
  name: string;
  status: 'interrogating' | 'waiting' | 'done';
}
