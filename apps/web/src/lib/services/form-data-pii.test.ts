import { describe, expect, it } from "vitest";
import { maskFormData } from "./form-data-pii";

describe("maskFormData", () => {
  it("masks both PAN and Aadhaar without restoring the other field", () => {
    const masked = maskFormData({
      personal: {
        fullName: "Amit Patel",
        panNumber: "ABCDE1234F",
        aadhaarNumber: "123456789012",
      },
      bankDetails: {
        accountNumber: "1234567890",
      },
    });

    expect(masked.personal).toEqual({
      fullName: "Amit Patel",
      panNumber: "XXXXX234F",
      aadhaarNumber: "XXXX XXXX 9012",
    });
    expect(masked.bankDetails).toEqual({
      accountNumber: "****7890",
    });
  });
});
