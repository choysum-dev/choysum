// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsengine

import (
	"errors"
	"strings"
	"testing"
)

func TestCryptoHashPasswordAndGenerateTokenErrors(t *testing.T) {
	engine := newTestQuickjsEngine(t, WithCrypto())

	prevHash := bcryptHashPassword
	bcryptHashPassword = func([]byte, int) ([]byte, error) { return nil, errors.New("bcrypt failed") }
	t.Cleanup(func() { bcryptHashPassword = prevHash })

	errText := evalString(t, engine, `(() => { try { $choysum.crypto.hashPassword("x"); return ''; } catch (e) { return String(e); } })()`)
	if !strings.Contains(errText, "bcrypt failed") {
		t.Fatalf("hashPassword error = %q", errText)
	}

	bcryptHashPassword = prevHash
	prevRand := cryptoTokenRandRead
	cryptoTokenRandRead = func([]byte) (int, error) { return 0, errors.New("rand failed") }
	t.Cleanup(func() { cryptoTokenRandRead = prevRand })

	errText = evalString(t, engine, `(() => { try { $choysum.crypto.generateToken(); return ''; } catch (e) { return String(e); } })()`)
	if !strings.Contains(errText, "rand failed") {
		t.Fatalf("generateToken error = %q", errText)
	}
}
