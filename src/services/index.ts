import type { Services } from "@/contracts/services";

let instance: Promise<Services> | undefined;

/**
 * Composition root. To go live, return HTTP clients that implement the same `Services`
 * contract here; nothing in the user interface changes.
 */
export function loadServices(): Promise<Services> {
  instance ??= import("@/simulation").then(async (simulation) =>
    simulation.createSimulatedServices(await simulation.openBrowserStorage()),
  );
  return instance;
}
