import { useState } from "react";
import { Button } from "@/components/ui/button";
import { chooseFolder } from "./assistant";
import { useAssistantThreads } from "./useAssistantThreads";

/** Shows and changes the folder Claude starts in. One setting for the whole app, saved as soon as it's picked. */
export function ClaudeFolder() {
  const { info } = useAssistantThreads();
  const [error, setError] = useState<string | null>(null);
  const problem = error ?? (info && !info.folder_exists ? "This folder no longer exists." : null);
  return (
    <>
      <span className="settings-file">
        <input type="text" readOnly aria-label="Claude's folder" title={info?.folder} value={info?.folder ?? ""} />
        <Button
          type="button"
          size="xs"
          variant="secondary"
          className="h-auto cursor-pointer appearance-none border-0 font-[inherit] text-xs"
          onClick={() => {
            setError(null);
            chooseFolder().catch((e) => setError(String(e)));
          }}
        >
          Change…
        </Button>
      </span>
      {problem && <small>⚠︎ {problem}</small>}
    </>
  );
}
