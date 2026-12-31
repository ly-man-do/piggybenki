import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { auth, type AuthState } from "../client.ts";
import { Button, Form, Logo, Section, TextField } from "../components.tsx";

export function SignIn({ state }: { state: AuthState }) {
  const queries = useQueryClient();
  const [creating, setCreating] = useState(state.needsSetup);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const submit = async () => {
    if (creating) await auth.signup({ name, email, password, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    else await auth.login({ email, password });
    queries.clear();
    await queries.invalidateQueries();
    location.assign("/");
  };
  return (
    <main className="mx-auto grid max-w-sm gap-5 px-4 pt-[12vh]">
      <h1 className="flex items-center justify-center gap-2.5 text-2xl"><Logo className="size-9" />piggybenki</h1>
      <Section title={creating ? "Create your account" : "Sign in"} hint={state.needsSetup && "This is the first account, so it will be the administrator."}>
      <Form
        onSubmit={submit} submit={creating ? "Create account" : "Sign in"}
        extra={state.signupsOpen && !state.needsSetup && (
          <Button onClick={() => setCreating(!creating)}>{creating ? "I have an account" : "Create an account"}</Button>
        )}
      >
        {creating && <TextField label="Name" autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} />}
        <TextField label="Email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <TextField
          label="Password" type="password" required value={password} onChange={(e) => setPassword(e.target.value)}
          autoComplete={creating ? "new-password" : "current-password"}
        />
      </Form>
      </Section>
    </main>
  );
}
