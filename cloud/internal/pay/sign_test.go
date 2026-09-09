package pay

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"testing"
)

// TestPaySignSkipsEmptyAndSignKey cross-checks Sign against a hand-built HMAC
// over the expected "k=v&k=v" message: empty values (attach) and the sign
// key itself must never enter the signed message.
func TestPaySignSkipsEmptyAndSignKey(t *testing.T) {
	params := map[string]string{
		"amount":       "100",
		"app_id":       "a",
		"attach":       "",
		"biz_order_no": "b",
		"nonce":        "n",
		"subject":      "s",
		"timestamp":    "1",
		"sign":         "must-be-ignored",
	}
	got := Sign(params, "secret")

	mac := hmac.New(sha256.New, []byte("secret"))
	mac.Write([]byte("amount=100&app_id=a&biz_order_no=b&nonce=n&subject=s&timestamp=1"))
	want := hex.EncodeToString(mac.Sum(nil))

	if got != want {
		t.Fatalf("Sign = %q, want %q", got, want)
	}
}

func TestPaySignDeterministicRegardlessOfMapOrder(t *testing.T) {
	a := Sign(map[string]string{"b": "2", "a": "1"}, "secret")
	b := Sign(map[string]string{"a": "1", "b": "2"}, "secret")
	if a != b {
		t.Fatalf("Sign not order-independent: %q vs %q", a, b)
	}
}

func TestPayVerifyAcceptsUppercaseAndRejectsWrongSign(t *testing.T) {
	params := map[string]string{"a": "1"}
	sign := Sign(params, "secret")

	if !Verify(params, "secret", strings.ToUpper(sign)) {
		t.Fatal("Verify should accept an uppercase-hex signature")
	}
	if Verify(params, "secret", "deadbeef") {
		t.Fatal("Verify should reject a wrong signature")
	}
	if Verify(params, "wrong-secret", sign) {
		t.Fatal("Verify should reject a signature made with a different secret")
	}
}
