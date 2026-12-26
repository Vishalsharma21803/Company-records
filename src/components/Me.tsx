"use client";
import { createContext, useContext } from "react";

/** Who is signed in, for the few labels that differ between the owner and everyone else. */
type Me = { owner: boolean; username: string };
const Ctx = createContext<Me>({ owner: false, username: "" });
export function MeProvider({ me, children }: { me: Me; children: React.ReactNode }) { return <Ctx.Provider value={me}>{children}</Ctx.Provider>; }
export const useMe = () => useContext(Ctx);
export const useAlumniLabel = () => (useMe().owner ? "LPU alumni" : "Same college");
