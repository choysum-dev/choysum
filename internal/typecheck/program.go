// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package typecheck

import (
	"context"
	"path/filepath"

	"github.com/buke/typescript-go-internal/v7/pkg/ast"
	"github.com/buke/typescript-go-internal/v7/pkg/compiler"
	"github.com/buke/typescript-go-internal/v7/pkg/core"
	"github.com/buke/typescript-go-internal/v7/pkg/tsoptions"
	"github.com/buke/typescript-go-internal/v7/pkg/tspath"
)

func buildProgram(ctx context.Context, host compiler.CompilerHost, fileNames []string, currentDir string, opts *core.CompilerOptions) (*compiler.Program, error) {
	rooted := make([]tspath.RootedFilePath, 0, len(fileNames))
	for _, name := range fileNames {
		rooted = append(rooted, rootedFilePath(name))
	}
	currentDir = filepath.ToSlash(filepath.Clean(currentDir))
	if currentDir == "" || currentDir == "." {
		currentDir = "/"
	}
	if !filepath.IsAbs(currentDir) {
		if abs, err := filepath.Abs(currentDir); err == nil {
			currentDir = filepath.ToSlash(abs)
		}
	}
	base := tspath.RootedDirectoryPathFromAbsolute(currentDir)
	config := tsoptions.NewParsedCommandLine(opts, rooted, nil, base, host.FS().CaseSensitivity())
	return compiler.NewProgram(ctx, compiler.ProgramOptions{
		Host:           host,
		Config:         config,
		SingleThreaded: core.TSTrue,
	})
}

func collectDiagnostics(ctx context.Context, program *compiler.Program) (diags []*ast.Diagnostic, err error) {
	if ctx == nil {
		ctx = context.Background()
	}
	defer func() {
		if r := recover(); r != nil {
			// typescript-go panics when a checker observes a canceled context.
			if ctxErr := ctx.Err(); ctxErr != nil {
				err = ctxErr
				return
			}
			panic(r)
		}
	}()
	diags = runProgramDiagnostics(ctx, program)
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return diags, nil
}

// Test hook for diagnostic collection edge cases.
var runProgramDiagnostics = func(ctx context.Context, program *compiler.Program) []*ast.Diagnostic {
	return compiler.GetDiagnosticsOfAnyProgram(
		ctx,
		program,
		nil,
		true,
		program.GetBindDiagnostics,
		program.GetSemanticDiagnostics,
	)
}
