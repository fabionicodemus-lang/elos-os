export const path = "/engenharia/projetos";
export const idPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/;
export function drawingKey(value: unknown) {
  if (typeof value !== "string") return "";
  const parts = value.split(".");
  return parts.length <= 2 && parts.every(v => idPattern.test(v)) ? value : "";
}
export function external(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !url.hostname.includes(".") || url.username || url.password || url.port ||
        value.length > 2048 || /[\s\\]/.test(value) || /[?&](access_token|refresh_token|x-amz-signature|x-goog-signature|sig|password)=/i.test(value)) return null;
    return url;
  } catch { return null; }
}
export function provider(host: string) {
  const match = (d: string) => host === d || host.endsWith("." + d);
  if (match("drive.google.com") || match("docs.google.com")) return "Google Drive";
  if (match("1drv.ms") || match("onedrive.live.com") || match("onedrive.com")) return "OneDrive";
  if (match("sharepoint.com")) return "SharePoint";
  if (match("dropbox.com") || match("dropboxusercontent.com")) return "Dropbox";
  return host;
}
export const rev = (n: number) => "R" + String(n).padStart(2,"0");
export type Sheet = {
  id:string; code:string; title:string; due:string|null; discipline:string; designer:string;
  design:string; designId:string; seq:number|null; current:string|null; link:string|null;
  pending:string|null; pendingSeq:number|null; pendingChanges:string; pendingLink:string|null;
  next:number|null; mustAck:boolean; scanSeq:number|null; approvedAt:string|null;
};
export type Design = {id:string;name:string;discipline:string;designer:string;folder:string|null;total:number;released:number};
export type Issue = {id:string;seq:number;state:string;changes:string;author:string;link:string|null;created_at:string;decided_at:string|null;decider:string|null;reason:string|null;confirmed:number;sent:number};
export type Row = Design & {code:string;title:string;seq:number|null;latest:number|null;due:string|null;state:string|null;link:string|null;must_ack:boolean;waiting:boolean};
export type Report = {
  project:string;manage:boolean;approve:boolean;inbox:number;sheet:Sheet;design:Design|null;rows:Row[];
  stats:{designs:number;total:number;released:number;review:number;late:number;disciplines:{discipline:string;total:number;released:number;review:number}[]};
  people:{id:string;name:string}[];history:Issue[];
  receipts:{seq:number;recipient:string;sender:string;created_at:string;acknowledged_at:string|null}[];
};
