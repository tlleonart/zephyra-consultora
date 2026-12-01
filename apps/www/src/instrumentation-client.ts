import { initBotId } from "botid/client/core";

// Vercel BotID on the contact form. Path, method and checkLevel must match
// checkBotId() in app/api/send-mail/route.ts: without this entry the server
// treats everyone as a bot. Always "basic" (free); Deep Analysis is billed.
initBotId({
  protect: [
    {
      path: "/api/send-mail",
      method: "POST",
      advancedOptions: { checkLevel: "basic" },
    },
  ],
});
