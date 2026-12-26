// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jobtoken

import "github.com/choysum-dev/choysum/pkg/scope"

type runtimeOptions struct {
	authConfigured         bool
	authInternalKey        string
	authJobTokenAllowedSAN []string
}

func newRuntimeOptions(authOpts scope.AuthRuntimeOptions, hasAuthOpts bool) runtimeOptions {
	opts := runtimeOptions{}
	if hasAuthOpts {
		opts.authConfigured = true
		opts.authInternalKey = authOpts.InternalKey
		if len(authOpts.JobTokenAllowedSANs) > 0 {
			opts.authJobTokenAllowedSAN = append([]string{}, authOpts.JobTokenAllowedSANs...)
		}
	}
	return opts
}

func runtimeOptionsFromScope(runtimeScope scope.Scope) runtimeOptions {
	if runtimeScope == nil {
		return newRuntimeOptions(scope.AuthRuntimeOptions{}, false)
	}
	authOpts, hasAuthOpts := scope.AuthRuntimeOptionsFromScope(runtimeScope)
	return newRuntimeOptions(authOpts, hasAuthOpts)
}
