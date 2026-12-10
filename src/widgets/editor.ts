import { invoke } from "@tauri-apps/api/core";
import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { TaskItem, TaskList } from "@tiptap/extension-list";

/** Clicking a link opens it in the default browser; the webview can't navigate on its own. */
const OpenLinks = Extension.create({
  name: "openLinks",
  addProseMirrorPlugins: () => [
    new Plugin({
      props: {
        handleClick: (_view, _pos, event) => {
          const link = (event.target as HTMLElement).closest("a[href]");
          if (!link) return false;
          invoke("open_external", { url: link.getAttribute("href") }).catch(console.error);
          return true;
        },
      },
    }),
  ],
});

/**
 * Rich-text extensions shared by Note and Markdown-file widgets. Markdown syntax converts as you
 * type: "# " headings, "- " / "1. " lists, "[ ] " tasks, "> " quote, "```" code, **bold**, *italic*,
 * `code`, ~~strike~~, "---" divider.
 */
export const stickyExtensions = () => [
  StarterKit.configure({ link: { openOnClick: false, autolink: true } }),
  TaskList,
  TaskItem.configure({ nested: true }),
  OpenLinks,
];
