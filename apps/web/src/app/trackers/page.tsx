import { redirect } from "next/navigation";

export default function TrackersRedirect() {
  redirect("/social?tab=trackers");
}
