import { redirect } from "next/navigation";

/** Old path — For projects now lives at /projects. */
export default function DashboardRedirect() {
  redirect("/projects");
}
