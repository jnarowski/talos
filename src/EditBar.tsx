import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { TalosState, Profile } from "./layout/profiles";
import logo from "../src-tauri/icons/talos.svg";

type Props = {
  state: TalosState;
  profile: Profile;
  onRenameProfile: (name: string) => void;
  onDeleteProfile: (key: string) => void;
  /** Make each row of widgets span this fraction of the screen width, split evenly. */
  onArrange: (fraction: number) => void;
  galleryOpen: boolean;
  onToggleGallery: () => void;
};

const ARRANGE_OPTIONS = [
  { label: "⅓ of screen", fraction: 1 / 3 },
  { label: "½ of screen", fraction: 1 / 2 },
  { label: "Full screen", fraction: 1 },
];

// Top bar while editing (main display): branding and profile menu on the left, actions on the right.
// "Add widget" toggles the gallery side panel.
export function EditBar({ state, profile, onRenameProfile, onDeleteProfile, onArrange, galleryOpen, onToggleGallery }: Props) {
  const [name, setName] = useState(profile.name);
  const [menu, setMenu] = useState<"profile" | "arrange" | null>(null);
  useEffect(() => setName(profile.name), [profile.name]);
  const save = () => {
    const n = name.trim();
    if (n && n !== profile.name) onRenameProfile(n);
    else setName(profile.name);
  };
  const count = (p: Profile) => Object.keys(p.displays).length;
  const toggle = (m: "profile" | "arrange") => setMenu((open) => (open === m ? null : m));

  return (
    <>
      {/* Clicking away closes the menu; without this the click lands on the backdrop and lowers Talos. */}
      {menu && <div className="edit-scrim" onClick={() => setMenu(null)} />}
      <div className="edit-bar">
        <span className="edit-brand">
          <img src={logo} alt="" />
          Talos
        </span>
        <div className="edit-menu-anchor">
          <button className={menu === "profile" ? "active" : undefined} onClick={() => toggle("profile")}>
            <span className="edit-label">Profile</span> {profile.name} ▾
          </button>
          {menu === "profile" && (
            <div className="edit-menu profile-menu">
              <label className="edit-field">
                <span className="edit-label">Profile name</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={save}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                    e.stopPropagation(); // Esc in the field shouldn't lower Talos
                  }}
                />
              </label>
              <div className="profile-list">
                <span className="edit-label">All profiles</span>
                {Object.values(state.profiles).map((p) => (
                  <div key={p.key} className="profile-row">
                    <span>{p.name}</span>
                    <span className="edit-label">
                      {count(p)} display{count(p) === 1 ? "" : "s"} · {Object.values(p.layout).filter((w) => !w.hidden).length} widgets
                    </span>
                    {p.key === profile.key ? (
                      <span className="edit-label">current</span>
                    ) : (
                      <button onClick={() => onDeleteProfile(p.key)}>Delete</button>
                    )}
                  </div>
                ))}
              </div>
              <div className="edit-label">A profile is created automatically for each monitor combination you connect.</div>
            </div>
          )}
        </div>
        <span className="edit-spacer" />
        <div className="edit-menu-anchor">
          <button className={menu === "arrange" ? "active" : undefined} onClick={() => toggle("arrange")}>
            Arrange ▾
          </button>
          {menu === "arrange" && (
            <div className="edit-menu arrange-menu">
              <span className="edit-label">Row width</span>
              {ARRANGE_OPTIONS.map(({ label, fraction }) => (
                <button
                  key={label}
                  onClick={() => {
                    onArrange(fraction);
                    setMenu(null);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
        <button className={galleryOpen ? "active" : undefined} onClick={onToggleGallery}>
          + Add widget
        </button>
        <button className="primary" onClick={() => invoke("lower")}>
          Done
        </button>
      </div>
    </>
  );
}
