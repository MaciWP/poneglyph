// One row's part of a file link in a reply. Claude Code opens a `Link` clicked inside a `Client`
// only while the Client listens to no pointer. So it listens until the pointer rests on it, says so
// once and stops; it listens again when `turn` changes, once the preview it asked for is gone.
import type { ClientModule } from "claude-code";
import type { Asked } from "./register.tsx";

export type LinkProps = { label: string; href: string; turn: number; bold?: boolean; italic?: boolean; strike?: boolean };

// Shorter than anyone takes to reach a link and press; long enough to let a passing pointer go.
const REST_MS = 80;

const PathLink: ClientModule<LinkProps, { asked: number }> = (props, surface) => {
  const { Link, Text } = surface.elements;
  const asked = surface.state?.asked === props.turn;
  if (!asked) {
    let stop: (() => void) | undefined;
    const ask = (at: number, isPressed: boolean) => {
      stop?.();
      clear();
      surface.setState({ asked: props.turn });
      surface.post({ href: props.href, turn: props.turn, before: at, after: surface.columns - at, isPressed } satisfies Asked);
    };
    const clear = surface.onPointer((event) => {
      if (event.type === "leave") {
        stop?.();
        stop = undefined;
      } else if (event.type === "up") ask(event.x, event.button === "left");
      else if (event.type !== "down") stop ??= surface.every(REST_MS, () => ask(event.x, false));
      else {
        // The press is this Client's now, so the click never reaches the Link: its release opens it.
        stop?.();
        stop = () => {};
      }
    });
  }
  return (
    <Text bold={props.bold} italic={props.italic} strikethrough={props.strike} inverse={asked}>
      <Link href={props.href}>{props.label}</Link>
    </Text>
  );
};

export default PathLink;
