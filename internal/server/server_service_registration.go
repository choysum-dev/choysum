// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package server

import (
	xfmt "golang.org/x/exp/errors/fmt"
)

var applyRegistrationWatchPlansForStartup = func(s *GRPCWebServer, plans []registrationWatchPlan) error {
	return s.applyRegistrationWatchPlans(plans)
}

var registerApplicationServiceBinding = func(s *GRPCWebServer, batch *registrationBatch, binding registrationBinding) error {
	return s.registerApplicationBinding(batch, binding)
}

func (s *GRPCWebServer) hasGrpcMethod(fullMethod string) bool {
	return s.registration.hasGrpcMethod(fullMethod)
}

func (s *GRPCWebServer) registerApplicationServices() (registrationBatchResult, error) {
	batch := s.registration.beginBatch()
	builder := s.newApplicationServiceBuilder()
	watchPlans := []registrationWatchPlan{}
	for _, plan := range builder.plans() {
		svc, err := builder.build(plan)
		if err != nil {
			return registrationBatchResult{}, err
		}
		if err := registerApplicationServiceBinding(s, batch, svc); err != nil {
			return registrationBatchResult{}, err
		}
		watchPlans = append(watchPlans, plan.Watches...)
	}

	registration := batch.commit()
	if err := applyRegistrationWatchPlansForStartup(s, watchPlans); err != nil {
		return registrationBatchResult{}, err
	}
	return registration, nil
}

func (s *GRPCWebServer) unregisterAllServices() error {
	if s.registry == nil {
		return nil
	}
	if err := s.registry.UnRegisterAll(); err != nil {
		return xfmt.Errorf("Failed to unregister all services: %w", err)
	}
	return nil
}

func (s *GRPCWebServer) registerBootstrapService() (bootstrapModeStartupResult, error) {
	svc := setupSplashBinding(s)
	batch := s.registration.beginBatch()
	if err := batch.registerBinding(s, svc); err != nil {
		return bootstrapModeStartupResult{}, xfmt.Errorf("Failed to register setup splash service: %w", err)
	}
	return bootstrapModeStartupResult{ServiceName: svc.Name(), Registration: batch.commit()}, nil
}
