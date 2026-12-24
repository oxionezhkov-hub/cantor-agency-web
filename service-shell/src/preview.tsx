import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { StaffPermissions } from "@/features/cabinet-admin/StaffPermissions";
import { AdminAccess } from "@/features/cabinet-admin/AdminAccess";
import { OwnerChecklist } from "@/features/cabinet-admin/OwnerChecklist";
import { CommentQueue } from "@/features/comments/CommentQueue";
import { StaffAccess } from "@/features/cabinet-admin/StaffAccess";
import { CabinetAccess } from "@/features/cabinet-admin/CabinetAccess";
import { validateServiceSearch } from "@/features/service/sections";
import "./styles.css";

const rootRoute = createRootRoute({ component: Outlet });
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  validateSearch: validateServiceSearch,
  component: Preview,
});
export function Preview() {
  const { section, focus, view } = indexRoute.useSearch();
  return <CabinetAccess section={section ?? "today"} focus={focus} view={view} />;
}
const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin",
  component: AdminAccess,
});
const adminChecklistRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/checklist",
  component: () => <AdminAccess checklist={<OwnerChecklist />} />,
});
const adminCommentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/comments",
  component: () => <AdminAccess comments={<CommentQueue />} />,
});
const adminStaffRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/admin/staff",
  component: () => <AdminAccess staff={<StaffPermissions />} />,
});
const cabinetRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/cabinet",
  component: () => <CabinetAccess entry section="today" />,
});
const staffRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/staff",
  component: StaffAccess,
});
const router = createRouter({
  basepath: import.meta.env.BASE_URL,
  routeTree: rootRoute.addChildren([
    indexRoute,
    adminRoute,
    adminChecklistRoute,
    adminCommentsRoute,
    adminStaffRoute,
    cabinetRoute,
    staffRoute,
  ]),
});
const target = document.getElementById("root");
if (!target) throw new Error("Preview root is missing");
createRoot(target).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
