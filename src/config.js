// Parametric Shield contract on GenLayer Studionet.
// Override with VITE_CONTRACT_ADDRESS to point the app at your own deployment.
// The default is the reference deployment recorded in deployments/studionet.json.
export const DEFAULT_CONTRACT = "0x62D6040b907DBeDCCC77a5C7956AFca61c06C6f7";
export const CONTRACT_ADDRESS = ((import.meta.env?.VITE_CONTRACT_ADDRESS ?? "").trim() || DEFAULT_CONTRACT);
export const NETWORK = "studionet";
export const EXPLORER_BASE = "https://explorer-studio.genlayer.com";
export const GEN_DECIMALS = 18;
