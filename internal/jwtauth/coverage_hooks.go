// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jwtauth

import (
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"io"
	"os"

	"github.com/golang-jwt/jwt/v5"
)

var (
	jwtParseWithClaimsFn        = jwt.ParseWithClaims
	jwtTokenSignedStringFn      = defaultJWTTokenSignedString
	osMkdirJWTKeysFn            = os.Mkdir
	rsaGenerateKeyFn            = defaultRSAGenerateKey
	x509MarshalPKIXPublicKeyFn  = x509.MarshalPKIXPublicKey
	jsonMarshalUserIndexEntryFn = defaultJSONMarshalUserIndexEntry
)

func init() {
	resetJWTAuthCoverageHookDefaults()
}

func resetJWTAuthCoverageHookDefaults() {
	jwtParseWithClaimsFn = jwt.ParseWithClaims
	jwtTokenSignedStringFn = defaultJWTTokenSignedString
	osMkdirJWTKeysFn = os.Mkdir
	rsaGenerateKeyFn = defaultRSAGenerateKey
	x509MarshalPKIXPublicKeyFn = x509.MarshalPKIXPublicKey
	jsonMarshalUserIndexEntryFn = defaultJSONMarshalUserIndexEntry
}

func defaultJWTTokenSignedString(token *jwt.Token, key interface{}) (string, error) {
	return token.SignedString(key)
}

func defaultRSAGenerateKey(reader io.Reader, bits int) (*rsa.PrivateKey, error) {
	return rsa.GenerateKey(reader, bits)
}

func defaultJSONMarshalUserIndexEntry(entry userIndexEntry) ([]byte, error) {
	return json.Marshal(entry)
}