// The account button and its dialog: signing in and out, and moving a browser's schematics online.
import { setTip } from "../ui/tips";
import { isShipped, removeFromLocalLibrary } from "../library/catalog";
import { confirmButton, element } from "../ui/elements";
import { loadLocalLibrary } from "../library/local-library";
import {
  account,
  addOnline,
  deleteAccount,
  getProviders,
  isOnline,
  onAccountChange,
  saveOnline,
  signIn,
  signOut,
  type OpenText,
} from "./account";
import { isPath, type Provider } from "./shared";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const plural = (count: number) => `${count} schematic${count === 1 ? "" : "s"}`;

function button(text: string, onClick: () => unknown, className = "") {
  const node = element("button", text, className);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

/** Moves what is saved in this browser to the account. Returns the paths that had to stay. */
async function moveOnline(): Promise<string[]> {
  const stayed: string[] = [];
  for (const [path, text] of Object.entries(loadLocalLibrary())) {
    const known = account()?.own[path];
    try {
      if (path.startsWith("@")) await addOnline(path);
      else if (isPath(path) && !isShipped(path) && (known === undefined || known === text))
        await saveOnline(path, text);
      else throw new Error("Not a path for online");
      removeFromLocalLibrary(path);
    } catch (error) {
      // Without an account or a server, there is no point in trying the rest.
      if (!account()) throw error;
      stayed.push(path);
    }
  }
  return stayed;
}

export function createAccountDialog(openText: () => OpenText) {
  const open = $("account");
  const dialog = $<HTMLDialogElement>("account-dialog");
  const body = $("account-body");
  const note = $("account-note");
  open.hidden = !isOnline;

  async function run(work: () => Promise<string | void>) {
    note.textContent = "";
    dialog.inert = true;
    try {
      note.textContent = (await work()) ?? "";
    } catch (error) {
      note.textContent = (error as Error).message;
    }
    dialog.inert = false;
    render();
  }

  function signedOut() {
    const choices = element("div", "Loading…", "account-choices");
    getProviders().then(
      (providers) => {
        const go = (label: string, provider: Provider, name?: string) =>
          button(label, () => run(() => signIn(provider, openText(), name)));
        choices.replaceChildren(
          ...providers.flatMap((provider) => {
            if (provider === "discord") return [go("Continue with Discord", provider)];
            if (provider === "github") return [go("Continue with GitHub", provider)];
            return ["Steve", "Alex"].map((name) => go(`Test account: ${name}`, provider, name));
          }),
        );
        if (!providers.length)
          choices.textContent = import.meta.env.DEV
            ? "To sign in with a test account, start the test server: vp run server"
            : "Signing in is not set up yet.";
      },
      (error: Error) => (choices.textContent = error.message),
    );
    return [
      element("h2", "Sign in"),
      element(
        "p",
        "With an account, your schematics are saved online: you have them on every device, and others can find and use them. Everything saved online is public.",
      ),
      choices,
      element(
        "p",
        "Use the same one every time, as each has its own account. Only your name there is kept, not your email address.",
        "muted",
      ),
    ];
  }

  function signedIn() {
    const { user, own, added } = account()!;
    const here = Object.keys(loadLocalLibrary()).length;
    const actions = element("div", "", "account-choices");
    if (here)
      actions.append(
        button(`Move ${plural(here)} from this browser online`, () =>
          run(async () => {
            const stayed = await moveOnline();
            return stayed.length
              ? `These stayed in this browser, as their path is taken or does not work online: ${stayed.join(", ")}`
              : "Everything is online now.";
          }),
        ),
      );
    actions.append(
      button("Sign out", () => run(signOut)),
      confirmButton("Delete account", "Delete it and all I saved online", () =>
        run(async () => {
          await deleteAccount();
          return "Your account is deleted.";
        }),
      ),
    );
    return [
      element("h2", user.name),
      element(
        "p",
        `@${user.handle} · ${plural(Object.keys(own).length)} online, ${Object.keys(added).length} added from others`,
        "muted",
      ),
      actions,
    ];
  }

  function render() {
    const user = account()?.user;
    open.textContent = user ? user.name : "Sign in";
    setTip(open, user ? `Your account, @${user.handle}` : "Save online and share");
    if (dialog.open) body.replaceChildren(...(user ? signedIn() : signedOut()));
  }

  open.addEventListener("click", () => show());
  $("account-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  onAccountChange(render);
  render();

  function show(message = "") {
    note.textContent = message;
    if (!dialog.open) dialog.showModal();
    render();
  }
  return { show };
}
