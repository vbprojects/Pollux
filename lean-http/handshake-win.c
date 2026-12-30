// RFC 6455 section 4.2.2. SHA-1 is a protocol constant here.
// leanc provides the Crypt32 import library but no Windows SDK headers.
// These declarations mirror wincrypt.h for the Windows x64 ABI.
#include <lean/lean.h>

__declspec(dllimport) int __stdcall CryptHashCertificate2(
    const unsigned short *, unsigned long, void *, const unsigned char *,
    unsigned long, unsigned char *, unsigned long *);
__declspec(dllimport) int __stdcall CryptBinaryToStringA(
    const unsigned char *, unsigned long, unsigned long, char *, unsigned long *);

LEAN_EXPORT lean_obj_res relay_accept_key(b_lean_obj_arg key) {
    static const char guid[] = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    unsigned char challenge[24 + sizeof(guid) - 1], digest[20];
    char encoded[29] = {0};
    unsigned long n = sizeof(digest), len = sizeof(encoded);
    const unsigned long base64_no_crlf = 0x00000001 | 0x40000000;
    if (lean_string_size(key) != 25) return lean_mk_string("");
    __builtin_memcpy(challenge, lean_string_cstr(key), 24);
    __builtin_memcpy(challenge + 24, guid, sizeof(guid) - 1);
    if (!CryptHashCertificate2(L"SHA1", 0, NULL, challenge, sizeof(challenge), digest, &n) ||
        n != sizeof(digest) ||
        !CryptBinaryToStringA(digest, n, base64_no_crlf, encoded, &len) || len != 28)
        return lean_mk_string("");
    return lean_mk_string(encoded);
}
