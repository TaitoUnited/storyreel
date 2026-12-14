# Limitations

- **Chromium only, and no Playwright.** It speaks CDP directly, so it can't reuse Playwright tests, locators or saved logins.
- **No iframes or shadow DOM** in its selectors.
- **The best voices are paid.** The local voice (Supertonic 3) is free and private but plainer; OpenAI's voices sound better, and OpenAI gets the text of your narration. VoxCPM2, local too, can speak a language in Supertonic's place ([porting.md](../otto/references/porting.md)). Every voice is AI-generated. The listening check needs OpenAI, or Whisper on your own machine with a 3 GB model and a GPU to run it fast.
- **A person or a critic still has to watch.** An agent that writes its own demo can script around a defect. [critic.md](../otto/references/critic.md) proposes an independent review of script and video, but that isn't built in yet.
- **Sign-in:** NTLM has been tested against a stand-in server that does the handshake, but not a real one. The Entra template has been tested for its logic only, against a stand-in page.
- **A known Chrome oddity:** very rarely, a new tab gets no mouse input. The cause is unknown. The toolkit detects it and opens another tab.
- **Input is real, but some browser UI isn't:** native date pickers don't show in recordings, and there is no file upload yet.

No support is promised, but issues and pull requests are welcome.
