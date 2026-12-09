export interface CommandTemplateDTO {
  id: number;
  key: string;
  label: string;
  msgType: number;
  payloadHex: string;
  expectType: number | null;
  description: string | null;
  builtin: boolean;
}

export interface RingtoneDTO {
  id: number;
  name: string;
  rtttl: string | null;
  binaryHex: string | null;
  source: string;
  notes: string | null;
  createdAt: string;
}

export interface LogoDTO {
  id: number;
  name: string;
  kind: string;
  width: number;
  height: number;
  bits: string;
  networkCode: string | null;
  createdAt: string;
}

export interface SessionDTO {
  id: number;
  portLabel: string;
  baudRate: number;
  wakeupBytes: number;
  dtr: boolean;
  rts: boolean;
  phoneModel: string | null;
  softwareVersion: string | null;
  imei: string | null;
  wokeUp: boolean;
  echoOnly: boolean;
  txBytes: number;
  rxBytes: number;
  echoFrames: number;
  phoneFrames: number;
  startedAt: string;
  endedAt: string | null;
}

export interface FrameLogDTO {
  id: number;
  sessionId: number | null;
  direction: string;
  classification: string;
  msgType: number | null;
  seq: number | null;
  rawHex: string;
  summary: string | null;
  createdAt: string;
}
