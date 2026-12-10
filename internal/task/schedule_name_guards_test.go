// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"errors"
	"testing"
)

func TestEncodeTranslatedScheduleNameMarshalFallback(t *testing.T) {
	original := marshalScheduleNameJSON
	t.Cleanup(func() { marshalScheduleNameJSON = original })
	marshalScheduleNameJSON = func(any) ([]byte, error) {
		return nil, errors.New("marshal boom")
	}
	if got := EncodeTranslatedScheduleName("name"); got != `{"en_US":""}` {
		t.Fatalf("fallback = %q", got)
	}
}
