import { createContext } from "react";

export type OwnerCtx = {
  ownerAccount: string | null;
  ownerSigningOut: boolean;
  ownerStatus: string;
  onOwnerSignOut: () => void;
};
export const OwnerContext = createContext<OwnerCtx | null>(null);