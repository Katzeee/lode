// Purpose: Registers all implemented desktop NodeView renderers into the central NodeView registry.

import { NodeOutlineView } from "./node-outline-view.tsx";
import { NodeTableView } from "./node-table-view.tsx";
import { registerNodeView } from "./node-view-registry.tsx";

registerNodeView("outline", NodeOutlineView);
registerNodeView("table", NodeTableView, { separatesOwnFields: true });
registerNodeView("cards", NodeOutlineView);
registerNodeView("calendar", NodeOutlineView);
registerNodeView("tabs", NodeOutlineView);
