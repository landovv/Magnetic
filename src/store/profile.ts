import { create } from "zustand";
import type { Profile } from "./persist";

type ProfileState = Profile & {
  onboarded: boolean;
  setName: (name: string) => void;
  setUsername: (username: string) => void;
  setAvatar: (avatar: string) => void;
  setBio: (bio: string) => void;
  setOnboarded: (value: boolean) => void;
  hydrate: (profile?: Profile) => void;
};

/** The profile on this machine: a name, a username, a short bio and an
 *  optional photo. The library stays local; the profile is mirrored to the
 *  social layer, while email and password live only in Supabase Auth. */
export const useProfile = create<ProfileState>((set) => ({
  name: "",
  username: "",
  hue: 210,
  avatar: "",
  bio: "",
  onboarded: false,

  setName: (name) => set({ name: name.slice(0, 32) }),
  setUsername: (username) => set({ username: username.replace(/\s/g, "").slice(0, 24) }),
  setAvatar: (avatar) => set({ avatar: avatar.startsWith("data:image/") ? avatar : "" }),
  setBio: (bio) => set({ bio: bio.replace(/\s+/g, " ").slice(0, 160) }),
  setOnboarded: (value) => set({ onboarded: value }),
  hydrate: (profile) => {
    if (profile) {
      const name = profile.name ?? "";
      const username = profile.username ?? "";
      set({
        name,
        username,
        hue: profile.hue ?? 210,
        avatar: profile.avatar ?? "",
        bio: profile.bio ?? "",
        // Existing users who already set up a profile skip the first-launch screen.
        onboarded: profile.onboarded ?? Boolean(name.trim() || username.trim()),
      });
    }
  },
}));
