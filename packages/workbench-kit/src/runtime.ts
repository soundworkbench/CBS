// Every namespace member here is retained by the shell's AMD provider.
// Keep the standalone records entry available through the source barrel only.
import * as m0 from "./shared-kit";
import * as m1 from "./patterns";
import * as m2 from "./viewer";
import * as m3 from "./shared-icons";
import * as m4 from "@radix-ui/react-dialog";
import * as m5 from "@radix-ui/react-dropdown-menu";
import * as m6 from "@radix-ui/react-tooltip";
import * as m7 from "@radix-ui/react-select";
import * as m8 from "@radix-ui/react-tabs";
import * as m9 from "@radix-ui/react-checkbox";
import * as m10 from "@radix-ui/react-switch";
import * as m11 from "@radix-ui/react-popover";
import * as m12 from "@radix-ui/react-collapsible";
import * as m13 from "@radix-ui/react-alert-dialog";
import * as m14 from "@radix-ui/react-separator";
import * as m15 from "@radix-ui/react-scroll-area";
import * as m16 from "@tanstack/react-table";
import * as m17 from "sonner";

import * as table from "./table";
import * as grid from "./grid";
import * as charts from "./charts";

export const sharedRuntime = {
  "@soundworkbench/workbench-kit": m0,
  "@soundworkbench/workbench-kit/patterns": m1,
  "@soundworkbench/workbench-kit/viewer": m2,
  "lucide-react": m3,
  "@radix-ui/react-dialog": m4,
  "@radix-ui/react-dropdown-menu": m5,
  "@radix-ui/react-tooltip": m6,
  "@radix-ui/react-select": m7,
  "@radix-ui/react-tabs": m8,
  "@radix-ui/react-checkbox": m9,
  "@radix-ui/react-switch": m10,
  "@radix-ui/react-popover": m11,
  "@radix-ui/react-collapsible": m12,
  "@radix-ui/react-alert-dialog": m13,
  "@radix-ui/react-separator": m14,
  "@radix-ui/react-scroll-area": m15,
  "@tanstack/react-table": m16,
  "sonner": m17,
  "@soundworkbench/workbench-kit/table": table,
  "@soundworkbench/workbench-kit/grid": grid,
  "@soundworkbench/workbench-kit/charts": charts,
} as const;
