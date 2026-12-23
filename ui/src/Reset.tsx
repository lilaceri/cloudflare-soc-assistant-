import { type FormEvent, useState } from "react";

/** Lets the owner set the demo back to its starting state, with a password. */
export function Reset({ onReset }: { onReset: (password: string) => Promise<unknown> }) {
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  /** Sends the password. */
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const field = event.currentTarget.querySelector("input") as HTMLInputElement;
    setState({ busy: true });
    try {
      await onReset(field.value);
      setState({});
    } catch (problem) {
      setState({ error: (problem as Error).message });
    }
  };
  return (
    <details className="reset">
      <summary>Reset the demo (owner only)</summary>
      <form onSubmit={submit}>
        <p>This deletes all incidents, chats, actions and logs, and restores two weeks of example history.</p>
        <input type="password" aria-label="Password" autoComplete="current-password" required />{" "}
        <button type="submit" disabled={state.busy}>
          {state.busy ? "Resetting…" : "Delete and restore"}
        </button>
        {state.error && <p role="alert">{state.error}</p>}
      </form>
    </details>
  );
}
