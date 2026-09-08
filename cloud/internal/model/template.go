package model

import "time"

// PageTemplate 是插件学习到的页面抽取模板,按 (host, signature) 唯一、全站共享。
// Body 为插件定义的 JSON,云端只存不解释。Failures >= MaxPageTemplateFailures 时视为禁用,
// 不再下发,直到 SavePageTemplate 用新 body 覆盖(计数归零)。硬删除。
type PageTemplate struct {
	ID        uint64 `gorm:"primaryKey"`
	Host      string `gorm:"size:253;not null;uniqueIndex:uk_page_templates_host_sig,priority:1"`
	Signature string `gorm:"size:64;not null;uniqueIndex:uk_page_templates_host_sig,priority:2"`
	Body      string `gorm:"type:text;not null"`
	Version   int32  `gorm:"not null;default:1"`
	CreatedBy uint64 `gorm:"index;not null"`
	Hits      int64  `gorm:"not null;default:0"`
	Failures  int32  `gorm:"not null;default:0"`
	LastHitAt *time.Time
	CreatedAt time.Time
	UpdatedAt time.Time
}

// MaxPageTemplateFailures 是模板被插件报告失败后禁用的阈值。
const MaxPageTemplateFailures = 3

// Disabled 报告模板是否因失败次数达到阈值而不再下发。
func (t PageTemplate) Disabled() bool { return t.Failures >= MaxPageTemplateFailures }
