import type { Messages } from "./messages/vi";

declare module "next-intl" {
  interface AppConfig {
    Messages: Messages;
    Locale: "vi" | "en";
  }
}
