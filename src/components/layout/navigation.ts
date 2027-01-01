import {
  Boxes,
  FlaskConical,
  Database,
  FileText,
  GitCompareArrows,
  History,
  LayoutDashboard,
  Shapes,
  SlidersHorizontal,
} from "lucide-react";
import type { Permission } from "@/domain/access";

export const NAVIGATION = [
  {
    section: "Engineering",
    items: [
      {
        to: "/integration-playground",
        label: "Integration Playground",
        icon: FlaskConical,
        permission: "playground.view",
      },
    ],
  },
  {
    section: "Overview",
    items: [{ to: "/", label: "Dashboard", icon: LayoutDashboard, permission: "dashboard.view" }],
  },
  {
    section: "Entity Management",
    items: [
      { to: "/entities", label: "Entities", icon: Boxes, permission: "entity.view" },
      { to: "/source-records", label: "Source Records", icon: Database, permission: "source.view" },
      {
        to: "/mapping",
        label: "Entity Mapping",
        icon: GitCompareArrows,
        permission: "mapping.view",
      },
      { to: "/history", label: "Mapping History", icon: History, permission: "history.view" },
    ],
  },
  {
    section: "Configuration",
    items: [
      { to: "/entity-types", label: "Entity Types", icon: Shapes, permission: "entityType.view" },
    ],
  },
  {
    section: "Internal",
    items: [
      {
        to: "/implementation-reference",
        label: "Implementation Reference",
        icon: FileText,
        permission: "reference.view",
      },
      {
        to: "/simulation-settings",
        label: "Simulation Settings",
        icon: SlidersHorizontal,
        permission: "simulation.configure",
      },
    ],
  },
] as const satisfies {
  section: string;
  items: { to: string; label: string; icon: unknown; permission: Permission }[];
}[];
