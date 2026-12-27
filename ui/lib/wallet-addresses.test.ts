import { describe, expect, it } from "vitest";
import { parseAddresses } from "./wallet-addresses.js";

const A = "0x1111111111111111111111111111111111111111";
const B = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";

describe("parseAddresses", () => {
  it("takes addresses one on a line, or separated by commas, semicolons and spaces, once each and lowercase", () => {
    expect(parseAddresses(`${A}\n${B}, ${A};${B.toLowerCase()}  \n\n`)).toEqual(
      { addresses: [A, B.toLowerCase()], wrong: [] },
    );
  });

  it("reads a list pasted with quotes, brackets and a full stop", () => {
    expect(parseAddresses(`["${A}", '${B}'].`)).toEqual({
      addresses: [A, B.toLowerCase()],
      wrong: [],
    });
  });

  it("names what isn't an address, once each: a name, a short address, one without 0x", () => {
    const short = A.slice(0, 30);
    const bare = A.slice(2);
    expect(parseAddresses(`anna.eth ${A} ${short}, ${bare} anna.eth`)).toEqual({
      addresses: [A],
      wrong: ["anna.eth", short, bare],
    });
  });

  it("finds nothing in an empty field", () => {
    expect(parseAddresses("  \n ")).toEqual({ addresses: [], wrong: [] });
  });
});
