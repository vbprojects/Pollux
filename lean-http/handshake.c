// RFC 6455 section 4.2.2. SHA-1 here is a protocol constant, not authentication.
#include <lean/lean.h>
#include <openssl/evp.h>
#include <string.h>

LEAN_EXPORT lean_obj_res relay_accept_key(b_lean_obj_arg key) {
    static const char guid[] = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    unsigned char challenge[24 + sizeof(guid) - 1], digest[EVP_MAX_MD_SIZE], encoded[29];
    unsigned int n = 0;
    if (lean_string_size(key) != 25) return lean_mk_string("");
    memcpy(challenge, lean_string_cstr(key), 24);
    memcpy(challenge + 24, guid, sizeof(guid) - 1);
    if (!EVP_Digest(challenge, sizeof(challenge), digest, &n, EVP_sha1(), NULL) ||
        n != 20 || EVP_EncodeBlock(encoded, digest, 20) != 28)
        return lean_mk_string("");
    return lean_mk_string((const char *)encoded);
}
