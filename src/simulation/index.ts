import { createAttendanceLeave, createTasksCalendar } from "./adapters/workforce-applications";
import { createWorkforceIntelligence } from "./adapters/workforce-intelligence";
import { createTally, createDeals, createShopTalk } from "./adapters/financial-applications";
import { createIntelligence } from "./adapters/intelligence";
import type { Services } from "@/contracts/services";
import { createAccessControl } from "./adapters/access-control";
import { createAudit } from "./adapters/audit";
import { createConnectorRegistry, type ProviderMap } from "./adapters/connector-registry";
import { createEntityMapping } from "./adapters/entity-mapping";
import { createEntityRegistry } from "./adapters/entity-registry";
import { createImplementationReference } from "./adapters/implementation-reference";
import {
  createBusinessContacts,
  createEsslConnector,
  createTeamManagement,
} from "./adapters/native-applications";
import { createSimulationControl } from "./adapters/simulation-control";
import { SimulationRuntime } from "./runtime";
import { createDemoDataset } from "./seed/dataset";
import { IndexedDbDriver } from "./storage/indexeddb-driver";
import { LocalStorageDriver } from "./storage/local-storage-driver";
import { initialiseStorage } from "./storage/migrations";
import type { StorageDriver } from "./storage/transaction";

const DATABASE_NAME = "aurumi-entity-registry";

export async function openBrowserStorage(): Promise<StorageDriver> {
  try {
    return await IndexedDbDriver.open(DATABASE_NAME, window.indexedDB);
  } catch (error) {
    // Data written by a newer build is still there; falling back would look like a reset.
    if (error instanceof DOMException && error.name === "VersionError") throw error;
    // Never fall back to memory: it would look like saved data and then disappear.
    return new LocalStorageDriver(DATABASE_NAME, window.localStorage);
  }
}

export async function createSimulatedServices(driver: StorageDriver): Promise<Services> {
  const schemaVersion = await initialiseStorage(driver, createDemoDataset);
  const runtime = new SimulationRuntime(driver);
  const accessControl = createAccessControl(runtime);
  const teamManagement = createTeamManagement(runtime, accessControl);
  const businessContacts = createBusinessContacts(runtime, accessControl);
  const essl = createEsslConnector(runtime, accessControl);
  const tally = createTally(runtime, accessControl);
  const deals = createDeals(runtime, accessControl);
  const shopTalk = createShopTalk(runtime, accessControl);
  const providers: ProviderMap = {
    TALLY: tally,
    TEAM_MANAGEMENT: teamManagement,
    BUSINESS_CONTACTS: businessContacts,
    ESSL: essl,
  };
  const entityRegistry = createEntityRegistry(runtime, accessControl, providers);
  const attendanceLeave = createAttendanceLeave(runtime, accessControl);
  const tasksCalendar = createTasksCalendar(runtime, accessControl);
  return {
    attendanceLeave,
    tasksCalendar,
    workforceIntelligence: createWorkforceIntelligence(runtime, {
      accessControl,
      teamManagement,
      essl,
      entityRegistry,
      attendanceLeave,
      tasksCalendar,
    }),
    tally,
    deals,
    shopTalk,
    intelligence: createIntelligence(runtime, {
      accessControl,
      tally,
      deals,
      shopTalk,
      businessContacts,
      entityRegistry,
    }),
    accessControl,
    teamManagement,
    businessContacts,
    essl,
    connectorRegistry: createConnectorRegistry(runtime, accessControl, providers),
    entityRegistry,
    entityMapping: createEntityMapping(runtime, accessControl, providers),
    audit: createAudit(runtime, accessControl),
    implementationReference: createImplementationReference(runtime, accessControl),
    simulation: createSimulationControl(runtime, createDemoDataset, schemaVersion),
  };
}
