import { redirect } from "next/navigation";

export default function CalloutsRedirect() {
  redirect("/social?tab=callouts");
}
