import { redirect } from "next/navigation";

/** The old address: hotel settings are on /settings, the Hestia link on /hestia. */
export default function Page() {
  redirect("/hestia");
}
