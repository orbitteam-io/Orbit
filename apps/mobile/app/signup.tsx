import { Redirect, useLocalSearchParams } from "expo-router";
import { signUpLinkTarget } from "@/features/auth/links";
import { useSession } from "@/providers/session";
import { LandOn } from "@/ui/navigation";

export default function SignUpLinkRoute() {
  const params = useLocalSearchParams<{ email?: string }>();
  const target = signUpLinkTarget(useSession(), params);
  // Signed in already: the app under it (never a second copy of it).
  if (target === "/") return <LandOn href="/" />;
  return target ? <Redirect href={target} /> : null;
}
