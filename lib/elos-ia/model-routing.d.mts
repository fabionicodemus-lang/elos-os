export type ModelProfile = "simple" | "document" | "analysis" | "review";
export const MODEL_PROFILES: Record<ModelProfile,{model:string;effort:string}>;
export function selectModelProfile(question:unknown,hasAttachments?:boolean,history?:unknown):ModelProfile;
