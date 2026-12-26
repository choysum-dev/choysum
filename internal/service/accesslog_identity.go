// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"

	"github.com/choysum-dev/choysum/internal/server/middleware/accesslog"
	"github.com/choysum-dev/choysum/pkg/auth"
)

// observeAuthenticatedIdentity records the request identity for the outer access log.
func observeAuthenticatedIdentity(ctx context.Context) {
	if ctx == nil {
		return
	}
	identity := auth.IdentityFromContext(ctx)
	if identity == nil {
		return
	}
	accesslog.ObserveIdentity(ctx, identity)
}
