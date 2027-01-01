import type { AskStatus } from "../types/ask";

export const pickerRoutes = ["sovereign", "openrouter-direct", "opencode-go"] as const;
export type PickerRoute = (typeof pickerRoutes)[number];
export type ConnectionStatusRoute = PickerRoute;

export function scopedProviderStatus(route: ConnectionStatusRoute, value: unknown): AskStatus {
  const result = value as AskStatus | null;
  if (!Array.isArray(result?.gateways) || !Array.isArray(result?.catalog)
    || !result.gateways.every(gateway => gateway?.gateway === route && typeof gateway.label === "string")
    || !result.catalog.every(model => model?.gateway === route && typeof model.id === "string")
    || (result.openrouter_discovery !== undefined && (route !== "openrouter-direct"
      || !Array.isArray(result.openrouter_discovery)
      || !result.openrouter_discovery.every(model => typeof model?.id === "string"
        && Array.isArray(model.input_modalities) && model.input_modalities.every(value => typeof value === "string")
        && Array.isArray(model.output_modalities) && model.output_modalities.every(value => typeof value === "string"))))) {
    throw new Error("Could not verify the provider status.");
  }
  return result;
}

/** Publish each independent catalog result without waiting for sibling providers. */
export async function discoverPickerRoutes(
  probe: (route: PickerRoute) => Promise<AskStatus>,
  publish: (route: PickerRoute, status: AskStatus | null) => void,
): Promise<void> {
  await Promise.all(pickerRoutes.map(async route => {
    let status: AskStatus | null;
    try {
      status = scopedProviderStatus(route, await probe(route));
    } catch {
      status = null;
    }
    publish(route, status);
  }));
}

/** A provider result replaces only that provider, including on failure or denial. */
export function replacePickerRoute(
  current: AskStatus | null, route: ConnectionStatusRoute, observation: AskStatus | null,
): AskStatus | null {
  const settings = current ?? observation;
  if (!settings) return null;
  return {
    ...settings,
    gateways: [...(current?.gateways.filter(row => row.gateway !== route) ?? []), ...(observation?.gateways ?? [])],
    catalog: [...(current?.catalog.filter(model => model.gateway !== route) ?? []), ...(observation?.catalog ?? [])],
    openrouter_discovery: route === "openrouter-direct"
      ? observation?.openrouter_discovery : current?.openrouter_discovery,
    openrouter_connected: route === "openrouter-direct" ? observation?.openrouter_connected === true : current?.openrouter_connected === true,
    go_project_work: route === "opencode-go" ? observation?.go_project_work === true : current?.go_project_work === true,
  };
}

export function pickerChoiceChecking(choice: string, checking: readonly string[]): boolean {
  const separator = choice.indexOf("::");
  return separator >= 0 && checking.includes(choice.slice(0, separator));
}
