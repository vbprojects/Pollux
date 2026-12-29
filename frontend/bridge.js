// No interpreter or network dependency. Only finite enum tags and scalar
// sizes cross the boundary into this freestanding Lean module.
import bytes from "./.build/machine.wasm";
import config from "./.build/config.json";
export { config };
export const lean = new WebAssembly.Instance(new WebAssembly.Module(bytes))
  .exports;

function tag(names, name) {
  const n = names.indexOf(name);
  if (n < 0) throw Error("Unknown Lean ABI tag: " + name);
  return n;
}

export function controller() {
  let phase = tag(config.phases, "boot"),
    profile = tag(config.profiles, "empty"),
    aside = false,
    epoch = 0;
  return {
    control(name) {
      return !!lean.relay_control(phase, profile, tag(config.controls, name));
    },
    acceptsWorker(event) {
      const id = config.events.indexOf(event);
      return id >= 0 && !!lean.relay_worker(id);
    },
    render(select) {
      for (const [selector, property, flag, yes, no] of config.bindings) {
        select(selector)[property] = lean.relay_control(phase, profile, flag)
          ? yes
          : no;
      }
      select("aside").hidden = !aside;
    },
    get storage() {
      return config.storage[profile];
    },
    get epoch() {
      return epoch;
    },
    dispatch(event, source = epoch) {
      const cmd = lean.relay_command(
        phase,
        profile,
        tag(config.events, event),
        epoch,
        source,
      );
      aside = !!lean.relay_aside(aside, cmd);
      phase = lean.relay_phase(phase, cmd);
      profile = lean.relay_profile(profile, cmd);
      if (lean.relay_rotate(cmd)) epoch = (epoch + 1) >>> 0;
      return {
        name: config.commands[cmd],
        message: config.messages[cmd],
        epoch,
      };
    },
  };
}
