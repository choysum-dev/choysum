package lifecycle

import (
	"context"
	"strings"

	"github.com/choysum-dev/choysum/internal/module/evolution/schema"
	"github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/scope"
)

type InstallRequest struct {
	Name            string
	WithDemo        bool
	SkipWebShell    bool
	WebShellProfile plan.WebShellProfile
}

type UpgradeRequest struct {
	Input           string
	WithDemo        bool
	SkipWebShell    bool
	WebShellProfile plan.WebShellProfile
}

type UninstallRequest struct {
	Name string
}

type Service interface {
	Install(ctx context.Context, req InstallRequest) error
	Upgrade(ctx context.Context, req UpgradeRequest) error
	Uninstall(ctx context.Context, req UninstallRequest) error
	SchemaPlan(ctx context.Context, moduleName string) (schema.SchemaPlan, error)
}

type service struct {
	manager *ModuleManager
}

func NewService(runtimeScope scope.Scope, compilerExecutor jsexecutor.ScriptExecutor, opts ...Option) Service {
	return &service{manager: NewModuleManager(runtimeScope, compilerExecutor, opts...)}
}

func (s *service) Install(ctx context.Context, req InstallRequest) error {
	ctx = WithOperationOptions(ctx, OperationOptions{
		WithDemo:        req.WithDemo,
		SkipWebShell:    req.SkipWebShell,
		WebShellProfile: req.WebShellProfile,
	})
	return s.manager.Install(ctx, strings.TrimSpace(req.Name))
}

func (s *service) Upgrade(ctx context.Context, req UpgradeRequest) error {
	ctx = WithOperationOptions(ctx, OperationOptions{
		WithDemo:        req.WithDemo,
		SkipWebShell:    req.SkipWebShell,
		WebShellProfile: req.WebShellProfile,
	})
	return s.manager.Upgrade(ctx, strings.TrimSpace(req.Input))
}

func (s *service) Uninstall(ctx context.Context, req UninstallRequest) error {
	return s.manager.Uninstall(ctx, strings.TrimSpace(req.Name))
}

func (s *service) SchemaPlan(ctx context.Context, moduleName string) (schema.SchemaPlan, error) {
	return s.manager.SchemaPlan(ctx, strings.TrimSpace(moduleName))
}
