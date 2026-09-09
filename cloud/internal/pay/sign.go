// Package pay implements the client side of the ops payment gateway protocol
// (https://ops.zerx.dev): HMAC-SHA256 request signing plus CreateOrder /
// QueryOrder calls, and the verification half used by the inbound webhook.
package pay

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"sort"
	"strings"
)

// Sign computes the ops gateway signature over params: keys are sorted ASCII
// ascending, empty values and the "sign" key itself are skipped, joined as
// "k=v&k=v", HMAC-SHA256'd with secret, and hex-encoded lowercase.
func Sign(params map[string]string, secret string) string {
	keys := make([]string, 0, len(params))
	for k, v := range params {
		if k == "sign" || v == "" {
			continue
		}
		keys = append(keys, k)
	}
	sort.Strings(keys)

	var b strings.Builder
	for i, k := range keys {
		if i > 0 {
			b.WriteByte('&')
		}
		b.WriteString(k)
		b.WriteByte('=')
		b.WriteString(params[k])
	}

	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(b.String()))

	return hex.EncodeToString(mac.Sum(nil))
}

// SignEqual compares two hex signatures case-insensitively in constant time.
func SignEqual(a, b string) bool {
	return hmac.Equal([]byte(strings.ToLower(a)), []byte(strings.ToLower(b)))
}

// Verify reports whether sign matches the signature computed from params.
func Verify(params map[string]string, secret, sign string) bool {
	return SignEqual(Sign(params, secret), sign)
}
